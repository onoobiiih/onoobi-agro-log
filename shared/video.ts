// Links de vídeo aceitos no vídeo-anúncio (usado no servidor e no navegador).
//  - YouTube: watch, youtu.be, shorts, live, embed
//  - Discord: link do ARQUIVO (cdn.discordapp.com / media.discordapp.net /attachments/...)
//  - Qualquer link https direto para .mp4, .webm, .mov, .m4v ou .ogv
export type VideoInfo =
  | { kind: 'youtube'; video_id: string; start: number }
  | { kind: 'video'; host: string; discord: boolean; expires_at: string | null };

const YT_ID = /^[A-Za-z0-9_-]{11}$/;
const YT_HOSTS = ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com'];
const DISCORD_CDN = ['cdn.discordapp.com', 'media.discordapp.net'];
const VIDEO_EXT = /\.(mp4|webm|mov|m4v|ogv)$/i;

function ytStart(t: string | null): number {
  if (!t) return 0;
  if (/^\d+$/.test(t)) return Number(t);
  const m = t.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
  return m ? Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0) : 0;
}

export function parseVideoUrl(raw: string): VideoInfo | { erro: string } {
  let u: URL;
  try { u = new URL(String(raw ?? '').trim()); } catch { return { erro: 'Cole o link completo do vídeo, começando com https://' }; }
  if (u.protocol !== 'https:') return { erro: 'Use um link https:// (seguro).' };
  const host = u.hostname.toLowerCase();
  if (host === 'youtu.be') {
    const id = u.pathname.slice(1).split('/')[0];
    return YT_ID.test(id) ? { kind: 'youtube', video_id: id, start: ytStart(u.searchParams.get('t')) } : { erro: 'Link do YouTube sem o código do vídeo.' };
  }
  if (YT_HOSTS.includes(host)) {
    const [, first, second] = u.pathname.split('/');
    const id = first === 'watch' ? u.searchParams.get('v') ?? '' : ['shorts', 'live', 'embed', 'v'].includes(first) ? second ?? '' : '';
    return YT_ID.test(id) ? { kind: 'youtube', video_id: id, start: ytStart(u.searchParams.get('t') ?? u.searchParams.get('start')) }
      : { erro: 'Não achei o código do vídeo nesse link do YouTube. Abra o vídeo e use Compartilhar → Copiar link.' };
  }
  if (host === 'discord.com' || host.endsWith('.discord.com') || host === 'discord.gg') {
    return { erro: 'Esse é o link da mensagem do Discord, não do vídeo. No Discord, abra o vídeo e copie o link do ARQUIVO (começa com https://cdn.discordapp.com/attachments/…).' };
  }
  if (DISCORD_CDN.includes(host)) {
    if (!u.pathname.startsWith('/attachments/') && !u.pathname.startsWith('/ephemeral-attachments/')) return { erro: 'Link do Discord sem arquivo de vídeo.' };
    // O Discord assina os links de arquivo; "ex" é o momento (em hexadecimal) em que o link deixa de funcionar.
    const ex = u.searchParams.get('ex');
    const exp = ex && /^[0-9a-f]{6,10}$/i.test(ex) ? new Date(parseInt(ex, 16) * 1000) : null;
    return { kind: 'video', host, discord: true, expires_at: exp && !Number.isNaN(exp.getTime()) ? exp.toISOString() : null };
  }
  if (VIDEO_EXT.test(u.pathname)) return { kind: 'video', host, discord: false, expires_at: null };
  return { erro: 'Link não aceito. Use um vídeo do YouTube, o link do arquivo de vídeo do Discord ou um link direto para .mp4/.webm.' };
}

/** Endereço para o player do YouTube (sem cookies de rastreamento). */
export function youtubeEmbed(id: string, opts: { autoplay?: boolean; start?: number; mute?: boolean } = {}) {
  const q = new URLSearchParams({ autoplay: opts.autoplay ? '1' : '0', mute: opts.mute ? '1' : '0', playsinline: '1', rel: '0', modestbranding: '1' });
  if (opts.start) q.set('start', String(opts.start));
  return `https://www.youtube-nocookie.com/embed/${id}?${q}`;
}
