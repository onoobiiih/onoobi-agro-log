// "Jogo falso" para testar o plugin sem o ETS2 (Linux/macOS).
// Carrega a biblioteca do plugin, chama scs_telemetry_init com funções de registro
// falsas e dispara os mesmos callbacks que o jogo dispararia numa viagem curta.
// Uso: ./fake_game ./libonoobi_telemetry.so
#include <dlfcn.h>
#include <chrono>
#include <cstdio>
#include <cstring>
#include <map>
#include <string>
#include <thread>
#include <vector>

#include "scssdk_telemetry.h"
#include "eurotrucks2/scssdk_eut2.h"
#include "eurotrucks2/scssdk_telemetry_eut2.h"
#include "common/scssdk_telemetry_common_configs.h"
#include "common/scssdk_telemetry_common_gameplay_events.h"

struct ChannelReg { scs_telemetry_channel_callback_t cb; scs_context_t ctx; scs_value_type_t type; };
static std::map<scs_event_t, scs_telemetry_event_callback_t> g_events;
static std::map<std::string, ChannelReg> g_channels;

static SCSAPI_RESULT reg_event(const scs_event_t e, const scs_telemetry_event_callback_t cb, const scs_context_t) { g_events[e] = cb; return SCS_RESULT_ok; }
static SCSAPI_RESULT unreg_event(const scs_event_t e) { g_events.erase(e); return SCS_RESULT_ok; }
static SCSAPI_RESULT reg_channel(const scs_string_t name, const scs_u32_t, const scs_value_type_t type, const scs_u32_t,
                                 const scs_telemetry_channel_callback_t cb, const scs_context_t ctx) {
  // Simula um jogo com SDK de reboques indexados: o nome legado "trailer." não existe
  if (std::strncmp(name, "trailer.", 8) == 0 && std::strncmp(name, "trailer.0.", 10) != 0) return SCS_RESULT_not_found;
  g_channels[name] = {cb, ctx, type};
  return SCS_RESULT_ok;
}
static SCSAPI_RESULT unreg_channel(const scs_string_t name, const scs_u32_t, const scs_value_type_t) { g_channels.erase(name); return SCS_RESULT_ok; }
static SCSAPI_VOID game_log(const scs_log_type_t, const scs_string_t msg) { std::fprintf(stderr, "[jogo] %s\n", msg); }

static void set_float(const char* ch, float v) {
  auto it = g_channels.find(ch); if (it == g_channels.end()) return;
  scs_value_t val{}; val.type = SCS_VALUE_TYPE_float; val.value_float.value = v; it->second.cb(ch, SCS_U32_NIL, &val, it->second.ctx);
}
static void set_bool(const char* ch, bool v) {
  auto it = g_channels.find(ch); if (it == g_channels.end()) return;
  scs_value_t val{}; val.type = SCS_VALUE_TYPE_bool; val.value_bool.value = v; it->second.cb(ch, SCS_U32_NIL, &val, it->second.ctx);
}
static void set_pos(double x, double z) {
  auto it = g_channels.find(SCS_TELEMETRY_TRUCK_CHANNEL_world_placement); if (it == g_channels.end()) return;
  scs_value_t val{}; val.type = SCS_VALUE_TYPE_dplacement; val.value_dplacement.position.x = x; val.value_dplacement.position.z = z;
  it->second.cb(SCS_TELEMETRY_TRUCK_CHANNEL_world_placement, SCS_U32_NIL, &val, it->second.ctx);
}
static scs_named_value_t sval(const char* n, const char* s) { scs_named_value_t a{}; a.name = n; a.index = SCS_U32_NIL; a.value.type = SCS_VALUE_TYPE_string; a.value.value_string.value = s; return a; }
static scs_named_value_t fval(const char* n, float f) { scs_named_value_t a{}; a.name = n; a.index = SCS_U32_NIL; a.value.type = SCS_VALUE_TYPE_float; a.value.value_float.value = f; return a; }
static scs_named_value_t uval(const char* n, unsigned u) { scs_named_value_t a{}; a.name = n; a.index = SCS_U32_NIL; a.value.type = SCS_VALUE_TYPE_u32; a.value.value_u32.value = u; return a; }
static scs_named_value_t end() { scs_named_value_t a{}; a.name = nullptr; return a; }
static void fire(scs_event_t e, const void* info = nullptr) { auto it = g_events.find(e); if (it != g_events.end()) it->second(e, info, nullptr); }

int main(int argc, char** argv) {
  const char* lib = argc > 1 ? argv[1] : "./libonoobi_telemetry.so";
  const double speedup = argc > 2 ? std::atof(argv[2]) : 1.0;  // acelera o envio para testes
  void* h = dlopen(lib, RTLD_NOW);
  if (!h) { std::fprintf(stderr, "dlopen: %s\n", dlerror()); return 1; }
  auto init = reinterpret_cast<SCSAPI_RESULT (*)(scs_u32_t, const scs_telemetry_init_params_t*)>(dlsym(h, "scs_telemetry_init"));
  auto shutdown = reinterpret_cast<SCSAPI_VOID (*)()>(dlsym(h, "scs_telemetry_shutdown"));
  if (!init || !shutdown) { std::fprintf(stderr, "símbolos ausentes\n"); return 1; }

  scs_telemetry_init_params_v101_t params{};
  params.common.game_name = "Euro Truck Simulator 2 (FALSO)";
  params.common.game_id = SCS_GAME_ID_EUT2;
  params.common.game_version = SCS_TELEMETRY_EUT2_GAME_VERSION_CURRENT;
  params.common.log = game_log;
  params.register_for_event = reg_event; params.unregister_from_event = unreg_event;
  params.register_for_channel = reg_channel; params.unregister_from_channel = unreg_channel;
  if (init(SCS_TELEMETRY_VERSION_1_01, &params) != SCS_RESULT_ok) { std::fprintf(stderr, "init falhou\n"); return 1; }
  std::fprintf(stderr, "[jogo] eventos=%zu canais=%zu\n", g_events.size(), g_channels.size());

  // Caminhão e trabalho
  std::vector<scs_named_value_t> truck = { sval("brand", "Genérico"), sval("name", "Cavalo 6x2"), fval("fuel.capacity", 800), end() };
  scs_telemetry_configuration_t truck_cfg{ SCS_TELEMETRY_CONFIG_truck, truck.data() };
  fire(SCS_TELEMETRY_EVENT_configuration, &truck_cfg);
  std::vector<scs_named_value_t> job = {
    sval("cargo.id", "grain"), sval("cargo", "Grãos"), fval("cargo.mass", 49000),
    sval("source.city.id", "lucas"), sval("source.city", "Lucas do Rio Verde"), sval("source.company.id", "coop_vv"), sval("source.company", "Cooperativa"),
    sval("destination.city.id", "lucas"), sval("destination.city", "Lucas do Rio Verde"), sval("destination.company.id", "fabrica_vv"),
    sval("destination.company", "Fábrica \"Vale Verde\""), uval("planned_distance.km", 15), uval("income", 1200), end() };
  scs_telemetry_configuration_t job_cfg{ SCS_TELEMETRY_CONFIG_job, job.data() };
  fire(SCS_TELEMETRY_EVENT_started);
  fire(SCS_TELEMETRY_EVENT_configuration, &job_cfg);

  // Dirige ~15 km: a cada "quadro" de envio avança posição e odômetro
  float odo = 412300, fuel = 600;
  double x = 1000;
  set_bool(SCS_TELEMETRY_TRUCK_CHANNEL_engine_enabled, true);
  const double frame_s = 0.26 / speedup;
  for (int i = 0; i < 40; ++i) {
    const float speed = i == 5 ? 30.0f : 21.0f;  // um excesso de velocidade (m/s)
    // Movimento fisicamente plausível para o tempo real decorrido
    odo += static_cast<float>(speed * frame_s / 1000.0); fuel -= 0.002f; x += speed * frame_s;
    set_float(SCS_TELEMETRY_TRUCK_CHANNEL_speed, speed);
    set_float(SCS_TELEMETRY_TRUCK_CHANNEL_navigation_speed_limit, 22.2f);
    set_float(SCS_TELEMETRY_TRUCK_CHANNEL_navigation_distance, static_cast<float>(15000 - (x - 1000)));
    set_float(SCS_TELEMETRY_TRUCK_CHANNEL_navigation_time, static_cast<float>((15000 - (x - 1000)) / 21.0));
    set_float(SCS_TELEMETRY_TRUCK_CHANNEL_odometer, odo);
    set_float(SCS_TELEMETRY_TRUCK_CHANNEL_fuel, fuel);
    set_float("trailer.0.cargo.damage", 0.01f + i * 0.0005f);
    set_bool("trailer.0.connected", true);
    set_pos(x, 2000);
    fire(SCS_TELEMETRY_EVENT_frame_end);
    std::this_thread::sleep_for(std::chrono::milliseconds(static_cast<int>(260 / speedup)));
  }
  // Entrega
  std::vector<scs_named_value_t> delivered = { fval("cargo.damage", 0.03f), fval("distance.km", 15), uval("revenue", 1200), end() };
  scs_telemetry_gameplay_event_t ev{ SCS_TELEMETRY_GAMEPLAY_EVENT_job_delivered, delivered.data() };
  fire(SCS_TELEMETRY_EVENT_gameplay, &ev);
  std::vector<scs_named_value_t> empty = { end() };
  scs_telemetry_configuration_t job_end{ SCS_TELEMETRY_CONFIG_job, empty.data() };
  fire(SCS_TELEMETRY_EVENT_configuration, &job_end);
  fire(SCS_TELEMETRY_EVENT_paused);
  shutdown();
  dlclose(h);
  std::fprintf(stderr, "[jogo] viagem simulada concluída\n");
  return 0;
}
