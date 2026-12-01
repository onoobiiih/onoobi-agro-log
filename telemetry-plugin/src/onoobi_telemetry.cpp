// =============================================================================
// ONOOBI AGRO LOG — plugin de telemetria para Euro Truck Simulator 2 / ATS
//
// Usa o SCS Telemetry SDK oficial (somente LEITURA). Nada é alterado no jogo:
// cargas, pesos, empresas e economia do jogo continuam sob controle do jogo.
//
// Envia pacotes JSON (um por datagrama UDP) para 127.0.0.1:<porta>, onde o
// ONOOBI CONNECT os recebe, assina e repassa ao servidor. Não há rede externa
// nem criptografia dentro do processo do jogo, para não travar o quadro.
//
// Pacotes:
//   {"t":<epoch ms>,"k":"state","d":{...}}        ~4 vezes por segundo
//   {"t":...,"k":"config","d":{"id":"job","attrs":{...}}}   quando a config muda
//   {"t":...,"k":"gameplay","d":{"id":"job.delivered","attrs":{...}}}
//   {"t":...,"k":"session","d":{"event":"paused|started"}}
//
// Porta: variável de ambiente ONOOBI_UDP_PORT (padrão 47800).
// Intervalo: ONOOBI_STATE_MS (padrão 250 ms).
// =============================================================================
#ifdef _WIN32
#  define WIN32_LEAN_AND_MEAN
#  define NOMINMAX
#  include <winsock2.h>
#  include <ws2tcpip.h>
#  pragma comment(lib, "ws2_32.lib")
typedef SOCKET socket_t;
#  define CLOSESOCK closesocket
#else
#  include <arpa/inet.h>
#  include <fcntl.h>
#  include <netinet/in.h>
#  include <sys/socket.h>
#  include <unistd.h>
typedef int socket_t;
#  define INVALID_SOCKET (-1)
#  define CLOSESOCK close
#endif

#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>

#include "scssdk_telemetry.h"
#include "eurotrucks2/scssdk_eut2.h"
#include "eurotrucks2/scssdk_telemetry_eut2.h"
#include "common/scssdk_telemetry_common_configs.h"
#include "common/scssdk_telemetry_common_channels.h"
#include "common/scssdk_telemetry_common_gameplay_events.h"
#include "common/scssdk_telemetry_truck_common_channels.h"
#include "common/scssdk_telemetry_trailer_common_channels.h"
#include "common/scssdk_telemetry_job_common_channels.h"

#define ONOOBI_PLUGIN_VERSION "0.1.0"

namespace {

// ---------------------------------------------------------------------------
// Estado coletado dos canais (atualizado pelo jogo a cada quadro)
// ---------------------------------------------------------------------------
struct State {
  float speed = 0, speed_limit = 0, fuel = 0, fuel_avg = 0, odometer = 0;
  float nav_distance = -1, nav_time = -1;  // GPS do próprio jogo: metros e segundos restantes (-1 = sem rota)
  bool fuel_warning = false, engine = false, parking_brake = false;
  double x = 0, y = 0, z = 0;
  float wear_engine = 0, wear_transmission = 0, wear_cabin = 0, wear_chassis = 0, wear_wheels = 0;
  bool trailer_connected = false;
  float trailer_cargo_damage = 0, trailer_wear_chassis = 0, trailer_wear_body = 0;
  float job_cargo_damage = 0;
  scs_u32_t game_time = 0;
  scs_s32_t rest_stop = 0;
  float local_scale = 0;
  float fuel_capacity = 0;
};

State g_state;
bool g_paused = true;
scs_log_t g_log = nullptr;
socket_t g_sock = INVALID_SOCKET;
sockaddr_in g_addr{};
std::chrono::steady_clock::time_point g_last_send;
int g_interval_ms = 250;

long long now_ms() {
  return std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count();
}

void log_msg(const char* msg) {
  if (g_log) g_log(SCS_LOG_TYPE_message, msg);
}

// ---------------------------------------------------------------------------
// JSON mínimo (sem dependências)
// ---------------------------------------------------------------------------
void json_escape(std::string& out, const char* s) {
  out += '"';
  for (const unsigned char* p = reinterpret_cast<const unsigned char*>(s ? s : ""); *p; ++p) {
    switch (*p) {
      case '"': out += "\\\""; break;
      case '\\': out += "\\\\"; break;
      case '\n': out += "\\n"; break;
      case '\r': out += "\\r"; break;
      case '\t': out += "\\t"; break;
      default:
        if (*p < 0x20) { char buf[8]; std::snprintf(buf, sizeof buf, "\\u%04x", *p); out += buf; }
        else out += static_cast<char>(*p);  // UTF-8 passa intacto
    }
  }
  out += '"';
}

void json_num(std::string& out, double v) {
  if (!std::isfinite(v)) { out += "null"; return; }
  char buf[64];
  std::snprintf(buf, sizeof buf, "%.10g", v);
  out += buf;
}

void json_value(std::string& out, const scs_value_t& v) {
  switch (v.type) {
    case SCS_VALUE_TYPE_bool: out += v.value_bool.value ? "true" : "false"; break;
    case SCS_VALUE_TYPE_s32: json_num(out, v.value_s32.value); break;
    case SCS_VALUE_TYPE_u32: json_num(out, v.value_u32.value); break;
    case SCS_VALUE_TYPE_s64: json_num(out, static_cast<double>(v.value_s64.value)); break;
    case SCS_VALUE_TYPE_u64: json_num(out, static_cast<double>(v.value_u64.value)); break;
    case SCS_VALUE_TYPE_float: json_num(out, v.value_float.value); break;
    case SCS_VALUE_TYPE_double: json_num(out, v.value_double.value); break;
    case SCS_VALUE_TYPE_string: json_escape(out, v.value_string.value); break;
    case SCS_VALUE_TYPE_fvector:
      out += '['; json_num(out, v.value_fvector.x); out += ','; json_num(out, v.value_fvector.y); out += ','; json_num(out, v.value_fvector.z); out += ']';
      break;
    case SCS_VALUE_TYPE_dvector:
      out += '['; json_num(out, v.value_dvector.x); out += ','; json_num(out, v.value_dvector.y); out += ','; json_num(out, v.value_dvector.z); out += ']';
      break;
    default: out += "null";
  }
}

void send_packet(const char* kind, const std::string& data) {
  if (g_sock == INVALID_SOCKET) return;
  std::string pkt;
  pkt.reserve(data.size() + 64);
  char ts[32];
  std::snprintf(ts, sizeof ts, "%lld", now_ms());  // inteiro exato (ms)
  pkt += "{\"t\":";
  pkt += ts;
  pkt += ",\"k\":\""; pkt += kind; pkt += "\",\"d\":"; pkt += data; pkt += '}';
  if (pkt.size() > 60000) return;  // limite de datagrama
  sendto(g_sock, pkt.data(), static_cast<int>(pkt.size()), 0, reinterpret_cast<const sockaddr*>(&g_addr), sizeof g_addr);
}

void send_state() {
  const State& s = g_state;
  std::string d;
  d.reserve(700);
  d += "{\"speed\":"; json_num(d, s.speed);
  d += ",\"limit\":"; json_num(d, s.speed_limit);
  d += ",\"x\":"; json_num(d, s.x);
  d += ",\"y\":"; json_num(d, s.y);
  d += ",\"z\":"; json_num(d, s.z);
  d += ",\"fuel\":"; json_num(d, s.fuel);
  d += ",\"fuel_cap\":"; json_num(d, s.fuel_capacity);
  d += ",\"fuel_avg\":"; json_num(d, s.fuel_avg);
  d += ",\"fuel_warning\":"; d += s.fuel_warning ? "true" : "false";
  d += ",\"odo\":"; json_num(d, s.odometer);
  d += ",\"engine\":"; d += s.engine ? "true" : "false";
  d += ",\"pbrake\":"; d += s.parking_brake ? "true" : "false";
  d += ",\"wear\":{\"engine\":"; json_num(d, s.wear_engine);
  d += ",\"transmission\":"; json_num(d, s.wear_transmission);
  d += ",\"cabin\":"; json_num(d, s.wear_cabin);
  d += ",\"chassis\":"; json_num(d, s.wear_chassis);
  d += ",\"wheels\":"; json_num(d, s.wear_wheels);
  d += "},\"trailer\":{\"connected\":"; d += s.trailer_connected ? "true" : "false";
  d += ",\"cargo_damage\":"; json_num(d, s.trailer_cargo_damage);
  d += ",\"wear_chassis\":"; json_num(d, s.trailer_wear_chassis);
  d += ",\"wear_body\":"; json_num(d, s.trailer_wear_body);
  d += "},\"job_cargo_damage\":"; json_num(d, s.job_cargo_damage);
  d += ",\"game_time\":"; json_num(d, s.game_time);
  d += ",\"rest_stop\":"; json_num(d, s.rest_stop);
  if (s.nav_distance >= 0) { d += ",\"nav_dist\":"; json_num(d, s.nav_distance); }
  if (s.nav_time >= 0) { d += ",\"nav_time\":"; json_num(d, s.nav_time); }
  d += ",\"local_scale\":"; json_num(d, s.local_scale);
  d += ",\"paused\":"; d += g_paused ? "true" : "false";
  d += '}';
  send_packet("state", d);
}

std::string attrs_json(const scs_named_value_t* attrs) {
  std::string d = "{";
  bool first = true;
  for (const scs_named_value_t* a = attrs; a && a->name; ++a) {
    if (!first) d += ',';
    first = false;
    std::string key = a->name;
    if (a->index != SCS_U32_NIL) key += "[" + std::to_string(a->index) + "]";
    json_escape(d, key.c_str());
    d += ':';
    json_value(d, a->value);
  }
  d += '}';
  return d;
}

// ---------------------------------------------------------------------------
// Callbacks
// ---------------------------------------------------------------------------
SCSAPI_VOID on_frame_end(const scs_event_t, const void* const, const scs_context_t) {
  const auto now = std::chrono::steady_clock::now();
  if (std::chrono::duration_cast<std::chrono::milliseconds>(now - g_last_send).count() < (g_paused ? 2000 : g_interval_ms)) return;
  g_last_send = now;
  send_state();
}

SCSAPI_VOID on_pause(const scs_event_t event, const void* const, const scs_context_t) {
  g_paused = (event == SCS_TELEMETRY_EVENT_paused);
  send_packet("session", g_paused ? "{\"event\":\"paused\"}" : "{\"event\":\"started\"}");
}

SCSAPI_VOID on_configuration(const scs_event_t, const void* const event_info, const scs_context_t) {
  const auto* info = static_cast<const scs_telemetry_configuration_t*>(event_info);
  if (!info || !info->id) return;
  // Capacidade do tanque vem da configuração do caminhão
  if (std::strcmp(info->id, SCS_TELEMETRY_CONFIG_truck) == 0) {
    for (const scs_named_value_t* a = info->attributes; a && a->name; ++a) {
      if (std::strcmp(a->name, SCS_TELEMETRY_CONFIG_ATTRIBUTE_fuel_capacity) == 0 && a->value.type == SCS_VALUE_TYPE_float) {
        g_state.fuel_capacity = a->value.value_float.value;
      }
    }
  }
  std::string d = "{\"id\":";
  json_escape(d, info->id);
  d += ",\"attrs\":";
  d += attrs_json(info->attributes);
  d += '}';
  send_packet("config", d);
}

SCSAPI_VOID on_gameplay(const scs_event_t, const void* const event_info, const scs_context_t) {
  const auto* info = static_cast<const scs_telemetry_gameplay_event_t*>(event_info);
  if (!info || !info->id) return;
  std::string d = "{\"id\":";
  json_escape(d, info->id);
  d += ",\"attrs\":";
  d += attrs_json(info->attributes);
  d += '}';
  send_packet("gameplay", d);
  send_state();  // garante o estado mais recente junto do evento
}

// Armazenadores genéricos de canal
SCSAPI_VOID store_float(const scs_string_t, const scs_u32_t, const scs_value_t* const value, const scs_context_t context) {
  *static_cast<float*>(context) = value ? value->value_float.value : 0.0f;
}
SCSAPI_VOID store_bool(const scs_string_t, const scs_u32_t, const scs_value_t* const value, const scs_context_t context) {
  *static_cast<bool*>(context) = value ? value->value_bool.value != 0 : false;
}
SCSAPI_VOID store_u32(const scs_string_t, const scs_u32_t, const scs_value_t* const value, const scs_context_t context) {
  *static_cast<scs_u32_t*>(context) = value ? value->value_u32.value : 0;
}
SCSAPI_VOID store_s32(const scs_string_t, const scs_u32_t, const scs_value_t* const value, const scs_context_t context) {
  *static_cast<scs_s32_t*>(context) = value ? value->value_s32.value : 0;
}
SCSAPI_VOID store_placement(const scs_string_t, const scs_u32_t, const scs_value_t* const value, const scs_context_t) {
  if (!value) return;
  g_state.x = value->value_dplacement.position.x;
  g_state.y = value->value_dplacement.position.y;
  g_state.z = value->value_dplacement.position.z;
}

bool open_socket() {
#ifdef _WIN32
  WSADATA wsa;
  if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) return false;
#endif
  g_sock = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP);
  if (g_sock == INVALID_SOCKET) return false;
#ifdef _WIN32
  u_long nonblock = 1;
  ioctlsocket(g_sock, FIONBIO, &nonblock);
#else
  fcntl(g_sock, F_SETFL, fcntl(g_sock, F_GETFL, 0) | O_NONBLOCK);
#endif
  int port = 47800;
  if (const char* env = std::getenv("ONOOBI_UDP_PORT")) port = std::atoi(env);
  if (const char* env = std::getenv("ONOOBI_STATE_MS")) g_interval_ms = std::max(100, std::atoi(env));
  std::memset(&g_addr, 0, sizeof g_addr);
  g_addr.sin_family = AF_INET;
  g_addr.sin_port = htons(static_cast<unsigned short>(port));
  g_addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);  // somente local
  return true;
}

}  // namespace

// =============================================================================
// Funções exportadas exigidas pelo SDK
// =============================================================================
SCSAPI_RESULT scs_telemetry_init(const scs_u32_t version, const scs_telemetry_init_params_t* const params) {
  if (version != SCS_TELEMETRY_VERSION_1_01 && version != SCS_TELEMETRY_VERSION_1_00) return SCS_RESULT_unsupported;
  const auto* p = static_cast<const scs_telemetry_init_params_v100_t*>(params);
  g_log = p->common.log;

  if (!open_socket()) {
    log_msg("[ONOOBI] falha ao abrir socket UDP local");
    return SCS_RESULT_generic_error;
  }

  // Eventos essenciais: sem eles o plugin não funciona
  if (p->register_for_event(SCS_TELEMETRY_EVENT_frame_end, on_frame_end, nullptr) != SCS_RESULT_ok ||
      p->register_for_event(SCS_TELEMETRY_EVENT_paused, on_pause, nullptr) != SCS_RESULT_ok ||
      p->register_for_event(SCS_TELEMETRY_EVENT_started, on_pause, nullptr) != SCS_RESULT_ok ||
      p->register_for_event(SCS_TELEMETRY_EVENT_configuration, on_configuration, nullptr) != SCS_RESULT_ok) {
    log_msg("[ONOOBI] falha ao registrar eventos");
    return SCS_RESULT_generic_error;
  }
  // Eventos de jogabilidade (SDK 1.10+). Em versões antigas apenas não chegam.
  p->register_for_event(SCS_TELEMETRY_EVENT_gameplay, on_gameplay, nullptr);

  // Canais. Registros que o jogo não suporta são ignorados.
  const scs_u32_t N = SCS_U32_NIL;
  const scs_u32_t F = SCS_TELEMETRY_CHANNEL_FLAG_none;
  auto& s = g_state;
  p->register_for_channel(SCS_TELEMETRY_TRUCK_CHANNEL_world_placement, N, SCS_VALUE_TYPE_dplacement, F, store_placement, nullptr);
  p->register_for_channel(SCS_TELEMETRY_TRUCK_CHANNEL_speed, N, SCS_VALUE_TYPE_float, F, store_float, &s.speed);
  p->register_for_channel(SCS_TELEMETRY_TRUCK_CHANNEL_navigation_speed_limit, N, SCS_VALUE_TYPE_float, F, store_float, &s.speed_limit);
  // Distância e tempo restantes do GPS do jogo (o SDK não fornece o traçado das estradas, só estes totais)
  p->register_for_channel(SCS_TELEMETRY_TRUCK_CHANNEL_navigation_distance, N, SCS_VALUE_TYPE_float, F, store_float, &s.nav_distance);
  p->register_for_channel(SCS_TELEMETRY_TRUCK_CHANNEL_navigation_time, N, SCS_VALUE_TYPE_float, F, store_float, &s.nav_time);
  p->register_for_channel(SCS_TELEMETRY_TRUCK_CHANNEL_fuel, N, SCS_VALUE_TYPE_float, F, store_float, &s.fuel);
  p->register_for_channel(SCS_TELEMETRY_TRUCK_CHANNEL_fuel_warning, N, SCS_VALUE_TYPE_bool, F, store_bool, &s.fuel_warning);
  p->register_for_channel(SCS_TELEMETRY_TRUCK_CHANNEL_fuel_average_consumption, N, SCS_VALUE_TYPE_float, F, store_float, &s.fuel_avg);
  p->register_for_channel(SCS_TELEMETRY_TRUCK_CHANNEL_odometer, N, SCS_VALUE_TYPE_float, F, store_float, &s.odometer);
  p->register_for_channel(SCS_TELEMETRY_TRUCK_CHANNEL_engine_enabled, N, SCS_VALUE_TYPE_bool, F, store_bool, &s.engine);
  p->register_for_channel(SCS_TELEMETRY_TRUCK_CHANNEL_parking_brake, N, SCS_VALUE_TYPE_bool, F, store_bool, &s.parking_brake);
  p->register_for_channel(SCS_TELEMETRY_TRUCK_CHANNEL_wear_engine, N, SCS_VALUE_TYPE_float, F, store_float, &s.wear_engine);
  p->register_for_channel(SCS_TELEMETRY_TRUCK_CHANNEL_wear_transmission, N, SCS_VALUE_TYPE_float, F, store_float, &s.wear_transmission);
  p->register_for_channel(SCS_TELEMETRY_TRUCK_CHANNEL_wear_cabin, N, SCS_VALUE_TYPE_float, F, store_float, &s.wear_cabin);
  p->register_for_channel(SCS_TELEMETRY_TRUCK_CHANNEL_wear_chassis, N, SCS_VALUE_TYPE_float, F, store_float, &s.wear_chassis);
  p->register_for_channel(SCS_TELEMETRY_TRUCK_CHANNEL_wear_wheels, N, SCS_VALUE_TYPE_float, F, store_float, &s.wear_wheels);
  // Primeiro reboque: nome com índice (SDK 1.14+) e nome legado
  for (const char* prefix : {"trailer.0.", "trailer."}) {
    const std::string pre(prefix);
    p->register_for_channel((pre + "connected").c_str(), N, SCS_VALUE_TYPE_bool, F, store_bool, &s.trailer_connected);
    p->register_for_channel((pre + "cargo.damage").c_str(), N, SCS_VALUE_TYPE_float, F, store_float, &s.trailer_cargo_damage);
    p->register_for_channel((pre + "wear.chassis").c_str(), N, SCS_VALUE_TYPE_float, F, store_float, &s.trailer_wear_chassis);
    p->register_for_channel((pre + "wear.body").c_str(), N, SCS_VALUE_TYPE_float, F, store_float, &s.trailer_wear_body);
  }
  p->register_for_channel(SCS_TELEMETRY_JOB_CHANNEL_cargo_damage, N, SCS_VALUE_TYPE_float, F, store_float, &s.job_cargo_damage);
  p->register_for_channel(SCS_TELEMETRY_CHANNEL_game_time, N, SCS_VALUE_TYPE_u32, F, store_u32, &s.game_time);
  p->register_for_channel(SCS_TELEMETRY_CHANNEL_next_rest_stop, N, SCS_VALUE_TYPE_s32, F, store_s32, &s.rest_stop);
  p->register_for_channel(SCS_TELEMETRY_CHANNEL_local_scale, N, SCS_VALUE_TYPE_float, F, store_float, &s.local_scale);

  g_last_send = std::chrono::steady_clock::now();
  std::string hello = "{\"event\":\"init\",\"plugin\":\"" ONOOBI_PLUGIN_VERSION "\",\"game\":";
  json_escape(hello, p->common.game_id);
  hello += ",\"game_name\":";
  json_escape(hello, p->common.game_name);
  hello += ",\"game_version\":";
  json_num(hello, p->common.game_version);
  hello += '}';
  send_packet("session", hello);
  log_msg("[ONOOBI] plugin de telemetria iniciado (somente leitura) — enviando para o ONOOBI CONNECT");
  g_paused = true;
  return SCS_RESULT_ok;
}

SCSAPI_VOID scs_telemetry_shutdown(void) {
  send_packet("session", "{\"event\":\"shutdown\"}");
  if (g_sock != INVALID_SOCKET) {
    CLOSESOCK(g_sock);
    g_sock = INVALID_SOCKET;
#ifdef _WIN32
    WSACleanup();
#endif
  }
  g_log = nullptr;
}

#ifdef _WIN32
BOOL APIENTRY DllMain(HMODULE, DWORD, LPVOID) { return TRUE; }
#endif
