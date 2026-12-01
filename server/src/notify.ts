// Notificações: gravadas no banco, enviadas em tempo real (WebSocket) e,
// opcionalmente, replicadas em canais do Discord via webhook.
import { decryptSecret } from './crypto';
import { sql, type Db } from './db';
import { publish } from './realtime';

export type Severity = 'info' | 'sucesso' | 'alerta' | 'critico';
export type DiscordChannel = 'fretes' | 'entregas' | 'producao' | 'comunicados' | 'urgentes';

export interface NotificationInput {
  userId?: string | null;
  orgId?: string | null;
  kind: string;
  severity?: Severity;
  title: string;
  body?: string;
  link?: string;
  data?: Record<string, unknown>;
  dedupeKey?: string;
  discord?: DiscordChannel;
}

export async function notify(n: NotificationInput, db: Db = sql) {
  const rows = await db`
    INSERT INTO notifications (user_id, org_id, kind, severity, title, body, link, data, dedupe_key)
    VALUES (${n.userId ?? null}, ${n.orgId ?? null}, ${n.kind}, ${n.severity ?? 'info'}, ${n.title}, ${n.body ?? ''},
            ${n.link ?? null}, ${n.data ?? {}}, ${n.dedupeKey ?? null})
    ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
    RETURNING id, kind, severity, title, body, link, created_at`;
  if (!rows.length) return; // já notificado
  const msg = { type: 'notification', notification: rows[0] };
  if (n.userId) publish(`user:${n.userId}`, msg);
  if (n.orgId) publish(`org:${n.orgId}`, msg);
  if (n.discord) sendDiscord(n.discord, n.orgId ?? null, n.title, n.body ?? '', n.severity ?? 'info').catch(() => {});
}

/** Agrupa notificações para enviar somente depois do COMMIT da transação. */
export class Outbox {
  items: NotificationInput[] = [];
  add(n: NotificationInput) { this.items.push(n); }
  async flush() {
    const items = this.items;
    this.items = [];
    for (const n of items) {
      try { await notify(n); } catch (e) { console.error('[notify]', e); }
    }
  }
}

const COLORS: Record<Severity, number> = { info: 0x2e7d32, sucesso: 0x43a047, alerta: 0xe0a82e, critico: 0xc62828 };

export async function sendDiscord(channel: DiscordChannel, orgId: string | null, title: string, body: string, severity: Severity) {
  const hooks = await sql`
    SELECT url_enc FROM discord_webhooks
     WHERE active AND channel = ${channel} AND (org_id IS NULL OR org_id = ${orgId})`;
  for (const h of hooks) {
    const url = decryptSecret(h.url_enc);
    if (!/^https:\/\/(discord\.com|discordapp\.com)\/api\/webhooks\//.test(url)) continue;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    try {
      await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          username: 'ONOOBI AGRO LOG',
          embeds: [{ title: title.slice(0, 250), description: body.slice(0, 1800), color: COLORS[severity] }],
          allowed_mentions: { parse: [] },
        }),
        signal: ctrl.signal,
      });
    } catch (e) {
      console.warn('[discord] falha ao enviar webhook:', (e as Error).message);
    } finally {
      clearTimeout(timer);
    }
  }
}
