// Download seguro de um arquivo pequeno da internet a pedido de um usuário (ex.: bipe do rádio PX a partir
// de um link). Protege o servidor contra links que apontem para a rede interna (SSRF):
//  - só https, porta padrão, sem usuário/senha no link;
//  - o nome é resolvido e endereços privados, de loopback, link-local etc. são recusados;
//  - redirecionamentos são seguidos manualmente (até 3), conferindo cada destino;
//  - limite de tempo e de tamanho, lendo aos poucos.
// Risco residual conhecido: "DNS rebinding" entre a conferência e a conexão (baixo impacto aqui, porque só
// devolvemos arquivos de áudio/vídeo ao próprio usuário que pediu).
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { badRequest } from '../errors';

function v4Private(ip: string): boolean {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !(n >= 0 && n <= 255))) return true;
  const [a, b] = p;
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168) || (a === 192 && b === 0 && p[2] === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
}
export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) return v4Private(ip);
  const x = ip.toLowerCase();
  if (x === '::' || x === '::1') return true;
  const mapped = x.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return v4Private(mapped[1]);
  return /^f[cd]/.test(x) || /^fe[89ab]/.test(x) || /^ff/.test(x) || x.startsWith('64:ff9b:') || x.startsWith('2001:db8');
}

export async function safeFetchBytes(raw: string, opts: { maxBytes: number; timeoutMs?: number; accept: (ct: string) => boolean }) {
  const allowPrivate = process.env.SAFE_FETCH_ALLOW_PRIVATE === '1'; // só para testes automatizados
  let url: URL;
  try { url = new URL(raw); } catch { throw badRequest('Link inválido: cole o endereço completo (https://…)'); }
  const deadline = AbortSignal.timeout(opts.timeoutMs ?? 8000);
  for (let hop = 0; hop < 4; hop++) {
    if (url.protocol !== 'https:' && !(allowPrivate && url.protocol === 'http:')) throw badRequest('Use um link https://');
    if (url.username || url.password) throw badRequest('Link com usuário/senha não é aceito');
    if (url.port && url.port !== '443' && !allowPrivate) throw badRequest('Link com porta diferente não é aceito');
    const host = url.hostname.replace(/^\[|\]$/g, '');
    let addrs: { address: string }[];
    try { addrs = isIP(host) ? [{ address: host }] : await lookup(host, { all: true }); } catch { throw badRequest('Não encontrei esse site. Confira o link.'); }
    if (!addrs.length || (!allowPrivate && addrs.some((a) => isPrivateAddress(a.address)))) throw badRequest('Esse endereço não é permitido');
    let res: Response;
    try {
      res = await fetch(url, { redirect: 'manual', signal: deadline, headers: { 'user-agent': 'ONOOBI-AGRO-LOG/0.3 (bipe do radio PX)', accept: 'audio/*,video/*;q=0.8,*/*;q=0.1' } });
    } catch (e: any) {
      throw badRequest(e?.name === 'TimeoutError' ? 'O site demorou demais para responder' : 'Não consegui baixar desse site');
    }
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) throw badRequest('O site redirecionou sem destino');
      url = new URL(loc, url);
      continue;
    }
    if (!res.ok) throw badRequest(`O site respondeu com erro ${res.status}. Use o link direto do arquivo de áudio.`);
    const ct = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (!opts.accept(ct)) throw badRequest(ct.startsWith('text/html') ? 'Esse link abre uma página, não um arquivo de áudio. Copie o link direto do áudio (termina em .mp3, .wav, .ogg…).' : `Tipo de arquivo não aceito (${ct || 'desconhecido'})`);
    const declared = Number(res.headers.get('content-length') ?? 0);
    if (declared > opts.maxBytes) throw badRequest(`Arquivo grande demais (máximo ${Math.round(opts.maxBytes / 1024)} KB)`);
    const reader = res.body?.getReader();
    if (!reader) throw badRequest('Resposta vazia');
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > opts.maxBytes) { reader.cancel().catch(() => {}); throw badRequest(`Arquivo grande demais (máximo ${Math.round(opts.maxBytes / 1024)} KB)`); }
      chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) { bytes.set(c, off); off += c.length; }
    return { bytes, mime: ct || 'application/octet-stream', finalUrl: url.toString() };
  }
  throw badRequest('Redirecionamentos demais');
}
