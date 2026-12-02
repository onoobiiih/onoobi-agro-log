// MEDIA & ADVERTISING CENTER — regras comuns ao servidor e ao app (formatos, públicos, agenda, links e incorporação).

export const FORMATOS = {
  tela_cheia: { label: 'Tela cheia', bloqueia: true },
  janela: { label: 'Janela central', bloqueia: true },
  video: { label: 'Vídeo publicitário', bloqueia: true },
  banner_topo: { label: 'Banner superior', bloqueia: false },
  banner_rodape: { label: 'Banner inferior', bloqueia: false },
  inicio: { label: 'Publicação na página inicial', bloqueia: false },
  carrossel: { label: 'Carrossel publicitário', bloqueia: false },
  fixada: { label: 'Publicação fixada', bloqueia: false },
  notificacao: { label: 'Notificação interna', bloqueia: false },
} as const;
export type Formato = keyof typeof FORMATOS;

export const NIVEIS = {
  informativo: { label: 'Informativo', cor: '#1565c0', peso: 1 },
  importante: { label: 'Importante', cor: '#ef6c00', peso: 3 },
  urgente: { label: 'Urgente', cor: '#c62828', peso: 5 },
  manutencao: { label: 'Manutenção', cor: '#6d4c41', peso: 3 },
  atualizacao: { label: 'Atualização do aplicativo', cor: '#2e7d32', peso: 2 },
  evento: { label: 'Evento oficial', cor: '#6a1b9a', peso: 2 },
  economico: { label: 'Comunicado econômico', cor: '#b8860b', peso: 2 },
  regulamento: { label: 'Alteração de regulamento', cor: '#37474f', peso: 3 },
} as const;
export type Nivel = keyof typeof NIVEIS;

/** Segmentos de público (a união dos marcados; filtros de atividade restringem o resultado). */
export const SEGMENTOS = {
  produtores: 'Produtores rurais',
  cooperativas: 'Proprietários de cooperativas',
  transportadoras: 'Transportadoras',
  motoristas: 'Motoristas autônomos',
  lojistas: 'Lojistas e fornecedores',
  industrias: 'Proprietários de indústrias',
  concessionarias: 'Concessionárias',
  gerentes: 'Gerentes',
  equipe: 'Equipe (pátio, despacho, moderação, marketing)',
} as const;
export type Segmento = keyof typeof SEGMENTOS;

export interface Publico {
  todos?: boolean; segmentos?: Segmento[]; orgs?: string[]; usuarios?: string[];
  novos_dias?: number | null; ativos_dias?: number | null; inativos_dias?: number | null;
}

export const BROADCAST_CATS = {
  comunicado: 'Comunicado narrado', boas_vindas: 'Boas-vindas', evento: 'Evento', patrocinador: 'Patrocinador', mercado: 'Mercado agrícola virtual',
  noticias: 'Notícias da comunidade', atualizacao: 'Atualizações', boletim: 'Boletim econômico',
} as const;

/** Modelos do editor visual. */
export const MODELOS = {
  comercial: { label: 'Publicidade comercial', fundo: '#0f3d2e', fundo2: '#1f6b3a', texto: '#ffffff', destaque: '#f2b705', animacao: 'zoom', titulo_pos: 'baixo' },
  sorteio: { label: 'Sorteio', fundo: '#5b1a8b', fundo2: '#c2185b', texto: '#ffffff', destaque: '#ffd54f', animacao: 'subir', titulo_pos: 'centro' },
  evento: { label: 'Evento', fundo: '#0d47a1', fundo2: '#00838f', texto: '#ffffff', destaque: '#ffca28', animacao: 'deslizar', titulo_pos: 'topo' },
  comunicado: { label: 'Comunicado', fundo: '#f5f1e8', fundo2: '#ece3cf', texto: '#1d2a1f', destaque: '#2e7d32', animacao: 'suave', titulo_pos: 'topo' },
  lancamento: { label: 'Lançamento de produto', fundo: '#111111', fundo2: '#3e2723', texto: '#ffffff', destaque: '#ff7043', animacao: 'zoom', titulo_pos: 'baixo' },
  parceiro: { label: 'Divulgação de parceiro', fundo: '#ffffff', fundo2: '#e8f5e9', texto: '#1b3a20', destaque: '#1565c0', animacao: 'suave', titulo_pos: 'centro' },
} as const;
export type Modelo = keyof typeof MODELOS;
export const ANIMACOES = { suave: 'Aparecer suave', zoom: 'Zoom', subir: 'Subir', deslizar: 'Deslizar' } as const;

// ---------------------------------------------------------------------------------------------- links
import { linkInfo } from './links';
export { instagramLink, linkInfo, PLATFORM_LABEL, whatsappLink } from './links';
/** Link externo aceito nos botões e publicações: só https, sem usuário/senha, sem IP nem endereço interno. */
export function checkLink(raw: unknown): { ok: true; url: string } | { ok: false; erro: string } {
  const i = linkInfo(String(raw ?? ''));
  return 'erro' in i ? { ok: false, erro: i.erro } : { ok: true, url: i.url };
}

// ---------------------------------------------------------------------------------------------- agenda
export interface Agenda { dias?: number[]; hora_ini?: string | null; hora_fim?: string | null; fuso?: string }
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
export const validHHMM = (s: unknown) => typeof s === 'string' && HHMM.test(s);

/** Dia da semana (0 = domingo) e minuto do dia no fuso informado. */
export function localParts(now: Date, fuso = 'America/Sao_Paulo'): { dow: number; min: number; ymd: string } {
  let tz = fuso;
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); } catch { tz = 'America/Sao_Paulo'; }
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(now).map((x) => [x.type, x.value]));
  const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
  return { dow, min: Number(p.hour) * 60 + Number(p.minute), ymd: `${p.year}-${p.month}-${p.day}` };
}

/** A campanha pode aparecer agora? (período, dias da semana e janela de horário, inclusive janelas que passam da meia-noite) */
export function inSchedule(agenda: Agenda | null | undefined, startsAt: string | Date | null | undefined, endsAt: string | Date | null | undefined, now = new Date()): boolean {
  if (startsAt && new Date(startsAt).getTime() > now.getTime()) return false;
  if (endsAt && new Date(endsAt).getTime() <= now.getTime()) return false;
  const a = agenda ?? {};
  const { dow, min } = localParts(now, a.fuso);
  const hasWin = validHHMM(a.hora_ini) && validHHMM(a.hora_fim);
  const toMin = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
  let day = dow;
  if (hasWin) {
    const ini = toMin(a.hora_ini!), fim = toMin(a.hora_fim!);
    if (ini === fim) { /* dia inteiro */ }
    else if (ini < fim) { if (min < ini || min >= fim) return false; }
    else { // passa da meia-noite (ex.: 22:00–02:00): de madrugada conta o dia anterior
      if (!(min >= ini || min < fim)) return false;
      if (min < fim) day = (dow + 6) % 7;
    }
  }
  if (a.dias && a.dias.length && a.dias.length < 7 && !a.dias.includes(day)) return false;
  return true;
}

/** Dispositivo pela largura da tela (métricas sem dados pessoais). */
export const deviceOf = (width: number) => (width < 700 ? 'celular' : width < 1100 ? 'tablet' : 'computador');

/** Duração em texto curto. */
export const fmtDur = (s: number | null | undefined) => {
  if (s == null || !Number.isFinite(s)) return '—';
  const t = Math.round(s);
  return t >= 60 ? `${Math.floor(t / 60)} min ${t % 60 ? `${t % 60} s` : ''}`.trim() : `${t} s`;
};
