#!/usr/bin/env bun
// =============================================================================
// ONOOBI CONNECT — ponte entre o plugin do ETS2 e o servidor ONOOBI AGRO LOG
//
//  plugin (UDP 127.0.0.1:47800)  →  CONNECT  →  HTTPS assinado (HMAC-SHA256)  →  servidor
//
// • Pareamento por código: o CONNECT mostra um código; o motorista digita no app.
// • O segredo do dispositivo fica só neste computador (arquivo de configuração).
// • Envia em lotes a cada segundo; guarda pacotes se a internet cair e reenvia.
// • Reduz o volume: no máximo 1 estado por segundo; eventos sempre preservados em ordem.
//
// Uso:
//   onoobi-connect --server https://seu-servidor            (primeira vez: pareia)
//   onoobi-connect                                           (próximas vezes)
//   onoobi-connect --reset                                   (esquece o pareamento)
// =============================================================================
import dgram from 'node:dgram';
import { createHmac } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, hostname, platform } from 'node:os';
import { dirname, join } from 'node:path';

const VERSION = '0.1.0';

interface Config { server: string; device_id?: string; device_secret?: string; user_name?: string; udp_port: number; last_seq: number }
interface Packet { t: number; k: string; d: any }

const args = process.argv.slice(2);
const arg = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const flag = (name: string) => args.includes(name);

const CONFIG_PATH = process.env.ONOOBI_CONNECT_CONFIG ?? (platform() === 'win32'
  ? join(process.env.APPDATA ?? homedir(), 'ONOOBI', 'connect.json')
  : join(homedir(), '.config', 'onoobi', 'connect.json'));

function loadConfig(): Config {
  const base: Config = { server: 'http://localhost:8080', udp_port: 47800, last_seq: 0 };
  if (existsSync(CONFIG_PATH)) Object.assign(base, JSON.parse(readFileSync(CONFIG_PATH, 'utf8')));
  if (arg('--server')) base.server = arg('--server')!.replace(/\/$/, '');
  if (arg('--porta')) base.udp_port = Number(arg('--porta'));
  return base;
}
function saveConfig(c: Config) {
  mkdirSync(dirname(CONFIG_PATH), { recursive: true });
  writeFileSync(CONFIG_PATH, JSON.stringify(c, null, 2), { mode: 0o600 });
}

const log = (...m: unknown[]) => console.log(`[${new Date().toLocaleTimeString('pt-BR')}]`, ...m);

async function post(cfg: Config, path: string, body: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(cfg.server + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body),
                                               signal: AbortSignal.timeout(15_000) });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

// ---------------------------------------------------------------------------
// Pareamento
// ---------------------------------------------------------------------------
async function pair(cfg: Config) {
  const name = arg('--nome') ?? `${hostname()} (${platform()})`;
  const start = await post(cfg, '/api/connect/pairing/start', { device_name: name });
  if (start.status !== 200) throw new Error(start.json?.erro?.mensagem ?? `Falha ao iniciar pareamento (${start.status})`);
  console.log('\n==============================================');
  console.log('  ONOOBI CONNECT — vincule este computador');
  console.log('  No app: Motorista → Telemetria → Vincular PC');
  console.log(`\n          CÓDIGO:  ${start.json.code}\n`);
  console.log('  O código expira em 10 minutos.');
  console.log('==============================================\n');
  const deadline = Date.now() + start.json.expires_in_s * 1000;
  while (Date.now() < deadline) {
    await Bun.sleep(3000);
    const r = await post(cfg, '/api/connect/pairing/poll', { poll_token: start.json.poll_token });
    if (r.json.status === 'vinculado') {
      cfg.device_id = r.json.device_id;
      cfg.device_secret = r.json.device_secret;
      cfg.user_name = r.json.user_name;
      saveConfig(cfg);
      log(`Vinculado a ${cfg.user_name}. Configuração salva em ${CONFIG_PATH}`);
      return;
    }
    if (r.status >= 400) throw new Error(r.json?.erro?.mensagem ?? 'Pareamento falhou');
  }
  throw new Error('Código expirado. Rode novamente para gerar outro.');
}

// ---------------------------------------------------------------------------
// Fila: no máximo 1 "state" por segundo; eventos sempre em ordem
// ---------------------------------------------------------------------------
class Queue {
  pending: Packet[] = [];
  private lastState: Packet | null = null;
  private lastStateQueuedAt = 0;
  stats = { received: 0, sent: 0, dropped: 0 };

  push(p: Packet) {
    this.stats.received++;
    if (p.k === 'state') {
      this.lastState = p;
      if (p.t - this.lastStateQueuedAt >= 1000) this.flushState();
      return;
    }
    this.flushState();               // estado mais recente antes do evento
    this.pending.push(p);
  }
  private flushState() {
    if (!this.lastState) return;
    this.pending.push(this.lastState);
    this.lastStateQueuedAt = this.lastState.t;
    this.lastState = null;
  }
  take(max = 300): Packet[] {
    if (this.lastState && Date.now() - this.lastStateQueuedAt > 1000) this.flushState();
    const batch = this.pending.slice(0, max);
    return batch;
  }
  ack(n: number) { this.pending.splice(0, n); this.stats.sent += n; }
  cap(limit = 20_000) {
    if (this.pending.length > limit) {
      // descarta estados antigos, preservando eventos
      const keep = this.pending.filter((p, i) => p.k !== 'state' || i > this.pending.length - limit / 2);
      this.stats.dropped += this.pending.length - keep.length;
      this.pending = keep;
    }
  }
}

// ---------------------------------------------------------------------------
// Envio assinado
// ---------------------------------------------------------------------------
async function sendBatch(cfg: Config, packets: Packet[], seq: number) {
  const body = JSON.stringify({ seq, plugin: VERSION, game: currentGame, packets });
  const ts = Date.now();
  const sig = createHmac('sha256', cfg.device_secret!).update(`${ts}.${body}`).digest('hex');
  return post(cfg, '/api/connect/ingest', body, { 'x-onoobi-device': cfg.device_id!, 'x-onoobi-timestamp': String(ts), 'x-onoobi-signature': sig });
}

let currentGame = 'eut2';

async function run(cfg: Config) {
  const queue = new Queue();
  const sock = dgram.createSocket('udp4');
  let lastPacketAt = 0;
  let lastInfo = '';
  sock.on('message', (msg) => {
    try {
      const p = JSON.parse(msg.toString('utf8')) as Packet;
      if (!p || typeof p.k !== 'string') return;
      lastPacketAt = Date.now();
      if (p.k === 'session' && p.d?.event === 'init') { currentGame = p.d.game ?? currentGame; log(`Jogo detectado: ${p.d.game_name} (plugin ${p.d.plugin})`); }
      if (p.k === 'config' && p.d?.id === 'job') {
        const a = p.d.attrs ?? {};
        lastInfo = a['cargo.id'] ? `Trabalho: ${a.cargo} — ${a['source.city']} → ${a['destination.city']} (empresa ${a['source.company.id']} → ${a['destination.company.id']})` : 'Sem trabalho ativo';
        log(lastInfo);
      }
      if (p.k === 'gameplay') log(`Evento do jogo: ${p.d?.id}`);
      queue.push(p);
      queue.cap();
    } catch { /* pacote inválido: ignora */ }
  });
  sock.on('error', (e) => { log('Erro no UDP:', e.message); process.exit(1); });
  sock.bind(cfg.udp_port, '127.0.0.1', () => log(`Aguardando o plugin do jogo em 127.0.0.1:${cfg.udp_port}`));

  let backoff = 1000;
  let seq = Math.max(cfg.last_seq + 1, Date.now());
  // Lote em voo: um reenvio manda EXATAMENTE os mesmos pacotes com a mesma sequência
  let inflight: { seq: number; packets: Packet[] } | null = null;
  const loop = async () => {
    if (!inflight) {
      const batch = queue.take();
      if (batch.length) inflight = { seq, packets: batch };
    }
    let wait = 1000;
    if (inflight) {
      try {
        const r = await sendBatch(cfg, inflight.packets, inflight.seq);
        if (r.status === 200 || r.status === 409) {   // 409 = sequência já recebida: o servidor já processou
          queue.ack(inflight.packets.length);
          cfg.last_seq = inflight.seq;
          seq = Math.max(inflight.seq + 1, Date.now());
          inflight = null;
          backoff = 1000;
          if (r.json?.load) lastInfo = `Carga ${r.json.load.code}: ${r.json.load.status}`;
        } else if (r.status === 401 && r.json?.erro?.codigo === 'RELOGIO_FORA_DA_JANELA') {
          log('O relógio do computador está fora de sincronia. Ajuste a data/hora do sistema.');
          backoff = Math.min(60_000, backoff * 2); wait = backoff;
        } else if (r.status === 403) {
          log('Dispositivo não autorizado (revogado no app?). Rode com --reset para parear de novo.');
          process.exit(2);
        } else if (r.status === 400) {
          log(`Lote rejeitado pelo servidor (${r.json?.erro?.mensagem ?? 'inválido'}); descartado.`);
          queue.ack(inflight.packets.length); queue.stats.dropped += inflight.packets.length; inflight = null;
        } else {
          log(`Servidor respondeu ${r.status}: ${r.json?.erro?.mensagem ?? ''}`);
          backoff = Math.min(60_000, backoff * 2); wait = backoff;
        }
      } catch (e) {
        log(`Sem conexão com o servidor (${(e as Error).message}). ${queue.pending.length} pacotes guardados.`);
        backoff = Math.min(60_000, backoff * 2); wait = backoff;
      }
    }
    setTimeout(loop, wait);
  };
  setTimeout(loop, 1000);
  setInterval(() => {
    saveConfig(cfg);
    const status = Date.now() - lastPacketAt < 5000 ? 'jogo conectado' : 'aguardando o jogo';
    log(`${status} · enviados ${queue.stats.sent} · na fila ${queue.pending.length}${lastInfo ? ' · ' + lastInfo : ''}`);
  }, 30_000);
  const stop = () => { saveConfig(cfg); sock.close(); process.exit(0); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

// ---------------------------------------------------------------------------
console.log(`ONOOBI CONNECT ${VERSION} — telemetria somente leitura para ONOOBI AGRO LOG`);
const cfg = loadConfig();
if (flag('--reset')) { delete cfg.device_id; delete cfg.device_secret; saveConfig(cfg); log('Pareamento apagado.'); }
if (flag('--ajuda') || flag('--help')) {
  console.log('Opções: --server <url>  --porta <udp>  --nome <nome do PC>  --reset');
  process.exit(0);
}
try {
  if (!cfg.device_id || !cfg.device_secret) await pair(cfg);
  else log(`Dispositivo vinculado a ${cfg.user_name ?? 'motorista'} · servidor ${cfg.server}`);
  await run(cfg);
} catch (e) {
  console.error('Erro:', (e as Error).message);
  process.exit(1);
}
