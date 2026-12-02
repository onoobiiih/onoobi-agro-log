// Links das campanhas e botões (servidor e navegador usam a mesma regra).
// Só HTTPS, sem usuário/senha no endereço, sem endereços internos; identifica a plataforma e, quando a
// própria plataforma oferece, o player oficial de incorporação (YouTube, Instagram, TikTok, Facebook).
// Quando não há incorporação oficial, o app mostra uma prévia com botão para abrir a publicação original.
import { parseVideoUrl, youtubeEmbed } from './video';

export type Platform = 'youtube' | 'instagram' | 'facebook' | 'tiktok' | 'whatsapp' | 'discord' | 'telegram' | 'x' | 'linkedin' | 'video' | 'pdf' | 'site';
export interface LinkInfo {
  url: string;
  host: string;
  platform: Platform;
  /** endereço do player oficial da plataforma (iframe), quando existe */
  embed: string | null;
  /** proporção do player incorporado (largura/altura) */
  aspect: number;
  label: string;
}

const PRIVATE_HOST = /^(localhost|.*\.local|.*\.internal|.*\.localhost)$/i;
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

const hostIs = (h: string, d: string) => h === d || h.endsWith(`.${d}`);

export const PLATFORM_LABEL: Record<Platform, string> = {
  youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook', tiktok: 'TikTok', whatsapp: 'WhatsApp', discord: 'Discord', telegram: 'Telegram',
  x: 'X (Twitter)', linkedin: 'LinkedIn', video: 'Vídeo', pdf: 'PDF', site: 'Site',
};

/** Valida e classifica um link. Devolve { erro } quando o link não é aceito. */
export function linkInfo(raw: string): LinkInfo | { erro: string } {
  const s = String(raw ?? '').trim();
  if (!s) return { erro: 'Informe o link.' };
  if (s.length > 1000) return { erro: 'Link longo demais.' };
  let u: URL;
  try { u = new URL(s); } catch { return { erro: 'Cole o link completo, começando com https://' }; }
  if (u.protocol !== 'https:') return { erro: 'Use um link seguro (https://).' };
  if (u.username || u.password) return { erro: 'O link não pode ter usuário ou senha.' };
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  if (!host.includes('.') || PRIVATE_HOST.test(host) || IPV4.test(host) || host.startsWith('[')) return { erro: 'Use o endereço público do site (não aceito IP ou endereço interno).' };
  if (u.port && u.port !== '443') return { erro: 'Use o endereço padrão do site (sem porta).' };
  const url = u.toString();
  const base = { url, host, embed: null as string | null, aspect: 16 / 9 };
  const path = u.pathname.split('/').filter(Boolean);

  if (hostIs(host, 'youtube.com') || host === 'youtu.be' || hostIs(host, 'youtube-nocookie.com')) {
    const v = parseVideoUrl(url);
    const shorts = path[0] === 'shorts';
    return { ...base, platform: 'youtube', label: 'YouTube', embed: 'erro' in v || v.kind !== 'youtube' ? null : youtubeEmbed(v.video_id, { start: v.start }), aspect: shorts ? 9 / 16 : 16 / 9 };
  }
  if (hostIs(host, 'instagram.com')) {
    // publicações, reels e IGTV têm o incorporador oficial /<tipo>/<código>/embed
    const i = path.findIndex((p) => ['p', 'reel', 'reels', 'tv'].includes(p));
    const code = i >= 0 ? path[i + 1] : null;
    const kind = i >= 0 ? (path[i] === 'reels' ? 'reel' : path[i]) : null;
    return { ...base, platform: 'instagram', label: 'Instagram', embed: code && /^[A-Za-z0-9_-]{5,40}$/.test(code) ? `https://www.instagram.com/${kind}/${code}/embed/` : null, aspect: 4 / 5 };
  }
  if (hostIs(host, 'tiktok.com')) {
    const i = path.indexOf('video');
    const id = i >= 0 ? path[i + 1] : null;
    return { ...base, platform: 'tiktok', label: 'TikTok', embed: id && /^\d{8,25}$/.test(id) ? `https://www.tiktok.com/embed/v2/${id}` : null, aspect: 9 / 16 };
  }
  if (hostIs(host, 'facebook.com') || host === 'fb.watch') {
    const isVideo = path.includes('videos') || path[0] === 'watch' || path[0] === 'reel' || host === 'fb.watch';
    const isPost = path.includes('posts') || path[0] === 'permalink.php' || path[0] === 'story.php';
    const embed = isVideo ? `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(url)}&show_text=false`
      : isPost ? `https://www.facebook.com/plugins/post.php?href=${encodeURIComponent(url)}&show_text=true` : null;
    return { ...base, platform: 'facebook', label: 'Facebook', embed, aspect: isVideo ? 16 / 9 : 1 };
  }
  if (host === 'wa.me' || hostIs(host, 'whatsapp.com')) return { ...base, platform: 'whatsapp', label: 'WhatsApp' };
  if (host === 'discord.gg' || hostIs(host, 'discord.com') || hostIs(host, 'discordapp.com')) {
    const v = parseVideoUrl(url);
    if (!('erro' in v) && v.kind === 'video') return { ...base, platform: 'video', label: 'Vídeo (Discord)' };
    return { ...base, platform: 'discord', label: 'Discord' };
  }
  if (host === 't.me' || hostIs(host, 'telegram.me')) return { ...base, platform: 'telegram', label: 'Telegram' };
  if (hostIs(host, 'x.com') || hostIs(host, 'twitter.com')) return { ...base, platform: 'x', label: 'X (Twitter)' };
  if (hostIs(host, 'linkedin.com')) return { ...base, platform: 'linkedin', label: 'LinkedIn' };
  if (/\.(mp4|webm|mov|m4v)$/i.test(u.pathname)) return { ...base, platform: 'video', label: 'Vídeo' };
  if (/\.pdf$/i.test(u.pathname)) return { ...base, platform: 'pdf', label: 'PDF' };
  return { ...base, platform: 'site', label: host.replace(/^www\./, '') };
}

/** Link do WhatsApp a partir de um número (só dígitos, com DDI). */
export function whatsappLink(num: string, text?: string): string | null {
  const d = String(num ?? '').replace(/\D/g, '');
  if (d.length < 10 || d.length > 15) return null;
  return `https://wa.me/${d}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
}

/** Link do Instagram a partir de @perfil ou de um link. */
export function instagramLink(v: string): string | null {
  const s = String(v ?? '').trim();
  if (!s) return null;
  if (/^https:\/\//i.test(s)) { const i = linkInfo(s); return 'erro' in i ? null : i.url; }
  const h = s.replace(/^@/, '');
  return /^[A-Za-z0-9._]{1,30}$/.test(h) ? `https://www.instagram.com/${h}/` : null;
}
