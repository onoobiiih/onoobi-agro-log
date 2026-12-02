// Web Push (RFC 8030/8291/8292) sem dependências: chaves VAPID (ECDSA P-256), cifragem aes128gcm (ECDH + HKDF)
// e envio ao serviço de push do navegador (Google, Mozilla, Apple, Microsoft).
import { decryptSecret, encryptSecret } from '../crypto';
import { sql } from '../db';
import { setting } from '../settings';

const subtle = crypto.subtle;
const b64u = (b: ArrayBuffer | Uint8Array) => Buffer.from(b instanceof Uint8Array ? b : new Uint8Array(b)).toString('base64url');
const fromB64u = (s: string) => new Uint8Array(Buffer.from(s, 'base64url'));
const concat = (...a: Uint8Array[]) => { const out = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let o = 0; for (const x of a) { out.set(x, o); o += x.length; } return out; };
const enc = new TextEncoder();

// Só os serviços de push conhecidos (o endereço vem do navegador; isto impede usar o servidor para chamar outros sites).
const PUSH_HOSTS = [/\.googleapis\.com$/, /\.push\.services\.mozilla\.com$/, /^web\.push\.apple\.com$/, /\.push\.apple\.com$/, /\.notify\.windows\.com$/, /^push\.services\.mozilla\.com$/];
export function validPushEndpoint(endpoint: string): boolean {
  try { const u = new URL(endpoint); return u.protocol === 'https:' && PUSH_HOSTS.some((r) => r.test(u.hostname)); } catch { return false; }
}

let cached: { publicKey: string; privateKey: CryptoKey } | null = null;
/** Chaves VAPID do servidor (criadas na primeira vez e guardadas cifradas no banco). */
export async function vapidKeys(): Promise<{ publicKey: string; privateKey: CryptoKey }> {
  if (cached) return cached;
  let [row] = await sql`SELECT public_key, private_enc FROM push_keys WHERE id = 1`;
  if (!row) {
    const kp = (await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
    const pub = b64u(await subtle.exportKey('raw', kp.publicKey));
    const jwk = JSON.stringify(await subtle.exportKey('jwk', kp.privateKey));
    await sql`INSERT INTO push_keys (id, public_key, private_enc) VALUES (1, ${pub}, ${encryptSecret(jwk)}) ON CONFLICT (id) DO NOTHING`;
    [row] = await sql`SELECT public_key, private_enc FROM push_keys WHERE id = 1`;
  }
  const privateKey = await subtle.importKey('jwk', JSON.parse(decryptSecret(row.private_enc)), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  cached = { publicKey: row.public_key, privateKey };
  return cached;
}

/** Cabeçalho Authorization do VAPID (JWT ES256). */
export async function vapidAuth(endpoint: string, subject: string): Promise<string> {
  const { publicKey, privateKey } = await vapidKeys();
  const aud = new URL(endpoint).origin;
  const header = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64u(enc.encode(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject })));
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, enc.encode(`${header}.${claims}`));
  return `vapid t=${header}.${claims}.${b64u(sig)}, k=${publicKey}`;
}

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, len: number): Promise<Uint8Array> {
  const key = await subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, len * 8));
}

/** Cifra a mensagem para a assinatura do navegador (RFC 8291, "aes128gcm"). */
export async function encryptPayload(payload: Uint8Array, p256dhB64: string, authB64: string, opts: { salt?: Uint8Array; serverKeys?: CryptoKeyPair } = {}): Promise<Uint8Array> {
  const uaPublic = fromB64u(p256dhB64), authSecret = fromB64u(authB64);
  if (uaPublic.length !== 65 || authSecret.length < 16) throw new Error('assinatura de push inválida');
  const as = opts.serverKeys ?? ((await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair);
  const asPublic = new Uint8Array(await subtle.exportKey('raw', as.publicKey));
  const uaKey = await subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await subtle.deriveBits({ name: 'ECDH', public: uaKey }, as.privateKey, 256));
  const ikm = await hkdf(authSecret, shared, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const salt = opts.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, concat(payload, new Uint8Array([2]))));
  const rs = new Uint8Array(4); new DataView(rs.buffer).setUint32(0, 4096);
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, ct);
}

export interface PushMessage { title: string; body?: string; url?: string; image?: string; tag?: string }

/** Envia para todas as assinaturas das pessoas. Assinaturas recusadas (404/410) são apagadas. */
export async function sendPush(userIds: string[], msg: PushMessage, fetcher: typeof fetch = fetch): Promise<{ enviados: number; falhas: number; removidos: number }> {
  if (!userIds.length) return { enviados: 0, falhas: 0, removidos: 0 };
  const subs = await sql`SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id IN ${sql(userIds)}`;
  const subject = String((await setting<any>('publicidade'))?.push_contato ?? 'mailto:suporte@onoobi.app');
  const body = enc.encode(JSON.stringify({ title: msg.title.slice(0, 120), body: (msg.body ?? '').slice(0, 300), url: msg.url ?? '#/novidades', image: msg.image, tag: msg.tag }));
  let enviados = 0, falhas = 0, removidos = 0;
  for (const s of subs) {
    if (!validPushEndpoint(s.endpoint)) { await sql`DELETE FROM push_subscriptions WHERE id = ${s.id}`; removidos++; continue; }
    try {
      const payload = await encryptPayload(body, s.p256dh, s.auth);
      const res = await fetcher(s.endpoint, {
        method: 'POST', body: payload,
        headers: { 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: '86400', urgency: 'normal', authorization: await vapidAuth(s.endpoint, subject) },
        signal: AbortSignal.timeout(10_000),
      });
      if (res.status === 404 || res.status === 410) { await sql`DELETE FROM push_subscriptions WHERE id = ${s.id}`; removidos++; }
      else if (res.ok) { enviados++; await sql`UPDATE push_subscriptions SET last_ok_at = now(), fail_count = 0 WHERE id = ${s.id}`; }
      else { falhas++; await sql`UPDATE push_subscriptions SET fail_count = fail_count + 1 WHERE id = ${s.id}`; }
    } catch {
      falhas++;
      await sql`UPDATE push_subscriptions SET fail_count = fail_count + 1 WHERE id = ${s.id}`;
    }
  }
  await sql`DELETE FROM push_subscriptions WHERE fail_count >= 20`;
  return { enviados, falhas, removidos };
}
