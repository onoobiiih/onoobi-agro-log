// Copiloto do motorista — respostas por regras (sem custo, funciona sem internet) e alertas proativos.
// Quando o administrador configura uma chave da API da Anthropic, perguntas livres vão para o modelo
// de IA (server/src/services/assistant.ts) com este mesmo contexto; as regras continuam como reserva.
import type { RoutePoi, Step } from './roads';
import { fmtKm } from './roads';

export interface CopilotCtx {
  driver?: string;
  load?: { code: string; product: string; qty_t: number; origin: string; destination: string; status: string; deadline_sim: string } | null;
  yard?: { stage: 'origem' | 'destino'; status: 'na_fila' | 'em_servico' | 'concluido'; position: number; eta_s: number; facility: string } | null;
  docs?: { pending_signatures: number; nfe: string | null } | null;
  route?: { km: number; main_km: number; remaining_km: number; roads: string[]; next: (Step & { in_km: number }) | null; ufs: string[] } | null;
  trip?: { mode: 'virtual' | 'telemetria'; moving: boolean; stop_reason: string | null; fuel_l: number; fuel_cap: number; km_per_l: number; eta_real_s: number; eta_sim_h: number } | null;
  pois_ahead?: (Pick<RoutePoi, 'id' | 'type' | 'name' | 'km' | 'route_side' | 'near' | 'price_factor'> & { in_km: number })[];
  telemetry?: { online: boolean; speed_kmh: number; limit_kmh: number | null; nav_km: number | null; nav_min: number | null; rest_min: number | null; fuel_l: number | null; fuel_cap: number | null } | null;
  sim_now?: string; time_scale?: number; diesel_price?: number | null;
}

const has = (q: string, ...words: string[]) => words.some((w) => q.includes(w));
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const h = (x: number) => (x >= 1 ? `${Math.floor(x)} h ${Math.round((x % 1) * 60)} min` : `${Math.round(x * 60)} min`);
const realT = (s: number) => (s >= 3600 ? h(s / 3600) : s >= 90 ? `${Math.round(s / 60)} min` : `${Math.round(s)} s`);

function rangeKm(c: CopilotCtx): number | null {
  if (c.trip?.mode === 'virtual') return c.trip.fuel_l * c.trip.km_per_l;
  if (c.telemetry?.fuel_l != null) return c.telemetry.fuel_l * (c.trip?.km_per_l ?? 2.3);
  return null;
}
function nextPoi(c: CopilotCtx, type: string) { return (c.pois_ahead ?? []).find((p) => p.type === type) ?? null; }

export function copilotAnswer(question: string, c: CopilotCtx): string {
  const q = norm(question);
  if (!c.load) {
    if (has(q, 'frete', 'carga', 'trabalho')) return 'Você não tem carga ativa. Abra a Central de fretes, escolha um frete compatível com seu caminhão e reserve. Eu passo a rota assim que você sair carregado.';
    return 'Estou pronto. Quando você reservar um frete, eu falo a fila do pátio, a rota, os postos e o tempo até o destino.';
  }
  const L = c.load;
  if (has(q, 'fila', 'carreg', 'descarreg', 'patio', 'doca', 'balanca')) {
    if (!c.yard) return `A carga ${L.code} não está no pátio agora (situação: ${L.status.replace(/_/g, ' ')}).`;
    const what = c.yard.stage === 'origem' ? 'carregar' : 'descarregar';
    if (c.yard.status === 'na_fila') return `Você é o ${c.yard.position}º da fila para ${what} em ${c.yard.facility}. Previsão de chamada em cerca de ${realT(c.yard.eta_s)}.`;
    if (c.yard.status === 'em_servico') return `Seu caminhão está na doca para ${what} em ${c.yard.facility}. Faltam cerca de ${realT(c.yard.eta_s)}.`;
    return c.yard.stage === 'origem' ? 'Carregamento concluído. Assine a nota e inicie a viagem no GPS.' : 'Descarga concluída.';
  }
  if (has(q, 'nota', 'documento', 'danfe', 'assin', 'mdfe', 'cte', 'ciot')) {
    if (!c.docs?.nfe) return 'A nota fiscal virtual sai quando o carregamento termina. Ela fica na sua área de Documentos.';
    return c.docs.pending_signatures > 0 ? `A nota ${c.docs.nfe} está pronta e falta a sua assinatura em ${c.docs.pending_signatures} documento(s). Toque em "Assinar documentos".`
      : `Documentos em dia: nota ${c.docs.nfe} assinada. Todos ficam em Documentos, prontos para conferir.`;
  }
  const r = c.route;
  if (has(q, 'posto', 'abastec', 'diesel', 'combust', 'tanque', 'autonomia')) {
    const range = rangeKm(c);
    const p = nextPoi(c, 'posto');
    const rem = r?.remaining_km ?? null;
    const parts: string[] = [];
    if (range != null) parts.push(`Seu diesel dá para cerca de ${Math.round(range)} km`);
    if (rem != null) parts.push(`faltam ${Math.round(rem)} km até ${L.destination}`);
    let s = parts.join(' e ') + (parts.length ? '. ' : '');
    if (range != null && rem != null) s += range > rem * 1.15 ? 'Dá para chegar sem abastecer, mas fique de olho. ' : 'Você precisa abastecer antes de chegar. ';
    if (p) s += `O próximo posto é o ${p.name}, em ${fmtKm(p.in_km)}, à ${p.route_side}${c.diesel_price ? `, diesel a ${(c.diesel_price * p.price_factor).toFixed(2).replace('.', ',')} ONC/L` : ''}. Toque nele no mapa para eu desviar a rota.`;
    else s += 'Não há posto cadastrado no resto do trajeto.';
    return s.trim();
  }
  if (has(q, 'oficina', 'mecanic', 'pneu', 'borrach', 'quebr', 'reparo', 'conserto')) {
    const p = nextPoi(c, 'oficina');
    return p ? `A próxima oficina é a ${p.name}, perto de ${p.near}, em ${fmtKm(p.in_km)} à ${p.route_side}. Posso desviar a rota até lá.` : 'Não encontrei oficina no resto do trajeto.';
  }
  if (has(q, 'descans', 'dormir', 'parar', 'parada', 'sono', 'cansad', 'jornada')) {
    const p = nextPoi(c, 'descanso');
    const law = 'A lei (CTB, art. 67-C) limita a direção contínua a 5h30 e prevê 30 minutos de descanso a cada 6 horas de condução.';
    const rest = c.telemetry?.rest_min != null ? ` O jogo indica descanso em ${h(Math.max(0, c.telemetry.rest_min) / 60)}.` : '';
    return `${p ? `O próximo ponto de parada é ${p.name}, em ${fmtKm(p.in_km)}.` : 'Não há ponto de parada cadastrado à frente; use um posto.'}${rest} ${law}`;
  }
  if (has(q, 'prazo', 'atras', 'chego', 'chegar', 'hora', 'tempo', 'falta', 'quanto', 'distancia', 'eta')) {
    if (!r) return `O prazo da carga ${L.code} é ${new Date(L.deadline_sim).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' })} (tempo simulado).`;
    let s = `Faltam ${Math.round(r.remaining_km)} km até ${L.destination}.`;
    if (c.telemetry?.online && c.telemetry.nav_km != null) s += ` No GPS do jogo faltam ${Math.round(c.telemetry.nav_km)} km${c.telemetry.nav_min != null ? ` (${h(c.telemetry.nav_min / 60)} de jogo)` : ''}.`;
    if (c.trip?.mode === 'virtual') s += ` No ritmo do app, chega em cerca de ${realT(c.trip.eta_real_s)} (≈ ${h(c.trip.eta_sim_h)} no relógio da simulação).`;
    if (c.sim_now && c.trip) {
      const arrive = new Date(new Date(c.sim_now).getTime() + c.trip.eta_sim_h * 3_600_000);
      const ok = arrive.getTime() <= new Date(L.deadline_sim).getTime();
      s += ok ? ' Dentro do prazo.' : ' Atenção: a previsão passa do prazo; evite paradas longas.';
    }
    return s;
  }
  if (has(q, 'velocid', 'limite', 'radar', 'multa')) {
    if (c.telemetry?.online) return `Você está a ${Math.round(c.telemetry.speed_kmh)} km/h${c.telemetry.limit_kmh ? `, limite ${Math.round(c.telemetry.limit_kmh)} km/h` : ''}. ${c.telemetry.limit_kmh && c.telemetry.speed_kmh > c.telemetry.limit_kmh + 3 ? 'Reduza.' : 'Tudo certo.'}`;
    return 'Sem telemetria do jogo agora. Na viagem virtual o caminhão respeita o limite automaticamente.';
  }
  if (has(q, 'rota', 'caminho', 'estrada', 'rodovia', 'vira', 'curva', 'como chego', 'proxim', 'gps')) {
    if (!r) return `A rota aparece quando a carga sai carregada. Destino: ${L.destination}.`;
    let s = `Rota até ${L.destination}: ${r.roads.join(' → ')}, ${Math.round(r.km)} km passando por ${r.ufs.join(', ')}.`;
    if (r.next) s += ` Próxima orientação em ${fmtKm(r.next.in_km)}: ${r.next.text}.`;
    return s;
  }
  return 'Posso ajudar com: rota e próxima curva, quanto falta e prazo, postos e autonomia do diesel, oficinas, descanso, fila do pátio e documentos. Pergunte do seu jeito.';
}

export interface CopilotAlert { key: string; text: string; level: 'info' | 'alerta' }
export function copilotAlerts(c: CopilotCtx): CopilotAlert[] {
  const out: CopilotAlert[] = [];
  const range = rangeKm(c);
  const rem = c.route?.remaining_km;
  const cap = c.trip?.fuel_cap ?? c.telemetry?.fuel_cap ?? null;
  const fuel = c.trip?.mode === 'virtual' ? c.trip.fuel_l : c.telemetry?.fuel_l ?? null;
  if (fuel != null && cap && fuel / cap < 0.12) out.push({ key: 'fuel12', level: 'alerta', text: 'Combustível na reserva. Escolha um posto no mapa.' });
  else if (range != null && rem != null && range < rem && fuel != null && cap && fuel / cap < 0.3) {
    const p = nextPoi(c, 'posto');
    out.push({ key: 'fuel30', level: 'info', text: `O diesel não dá para chegar ao destino.${p ? ` Próximo posto: ${p.name}, em ${fmtKm(p.in_km)}.` : ''}` });
  }
  if (c.telemetry?.online && c.telemetry.limit_kmh && c.telemetry.speed_kmh > c.telemetry.limit_kmh + 5) out.push({ key: 'speed', level: 'alerta', text: `Acima do limite de ${Math.round(c.telemetry.limit_kmh)} quilômetros por hora.` });
  if (c.telemetry?.online && c.telemetry.rest_min != null && c.telemetry.rest_min < 45 && c.telemetry.rest_min >= 0) out.push({ key: 'rest', level: 'info', text: 'Hora de planejar o descanso.' });
  return out;
}
