// Atualizações em tempo real via WebSocket (Bun.serve). Tópicos:
//   user:<id>, org:<id>, admin, public, telemetry:<userId>
// Para várias instâncias do servidor, troque por Redis pub/sub (ver docs/ARQUITETURA.md).
import type { Server } from 'bun';

let server: Server | null = null;
export function setServer(s: Server) { server = s; }

export function publish(topic: string, payload: unknown) {
  server?.publish(topic, JSON.stringify(payload));
}

// Rádio PX: quem está sintonizado em cada canal (contagem em memória desta instância)
const radioTuned = new Map<number, Set<string>>();
export function radioTune(connId: string, from: number | null, to: number | null) {
  if (from != null) radioTuned.get(from)?.delete(connId);
  if (to != null) (radioTuned.get(to) ?? radioTuned.set(to, new Set()).get(to)!).add(connId);
}
export function radioListeners(ch: number): number { return radioTuned.get(ch)?.size ?? 0; }
