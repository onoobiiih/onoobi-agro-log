// Tacógrafo digital e pontuação dos motoristas, calculados só com dados reais da telemetria do jogo
// (amostras de trajeto a cada ~10 s, eventos e ocorrências). Sem telemetria no período, o resultado diz "sem dados".
import { sql, num, type Db } from '../db';
import { allSettings } from '../settings';

export interface TacoQuery { userId: string; loadId?: string | null; de?: string | null; ate?: string | null }
export type SegTipo = 'direcao' | 'parado' | 'descanso' | 'pausado' | 'sem_sinal';
export interface Segment { tipo: SegTipo; ini: string; fim: string; min: number; km: number; vmax: number; gt_ini: number | null; gt_fim: number | null }

const GAP_S = 60;   // acima disso entre duas amostras: interrupção de telemetria

export function computeTacho(rows: any[], cfg: any) {
  const base: 'jogo' | 'real' = cfg.base_tempo === 'real' ? 'real' : 'jogo';
  const tol = num(cfg.tolerancia_velocidade_pct ?? 10);
  const contMax = num(cfg.direcao_continua_max_min ?? 330);
  const pausaMin = num(cfg.pausa_min ?? 30);
  const jornadaMax = num(cfg.jornada_max_min ?? 600);
  const interMin = num(cfg.interjornada_min ?? 660);
  const restAfter = num(cfg.parado_descanso_min ?? 15);
  const segs: Segment[] = [];
  const speed: { t: string; v: number; lim: number | null; gt: number | null }[] = [];
  const excessos: { t: string; v: number; lim: number; x: number | null; z: number | null }[] = [];
  let kmTotal = 0;
  let realDriveMin = 0;   // tempo real dirigindo (para a velocidade média, que não pode usar o relógio acelerado)
  let vmax = 0;
  let inOver = false;
  // duração de cada intervalo na base escolhida (minutos): jogo usa o relógio do jogo; real usa o relógio do servidor
  const durMin = (a: any, b: any) => {
    const realMin = (new Date(b.at).getTime() - new Date(a.at).getTime()) / 60_000;
    if (base === 'real') return realMin;
    if (a.game_time_min != null && b.game_time_min != null) {
      const g = num(b.game_time_min) - num(a.game_time_min);
      if (g >= 0 && g < 24 * 60) return g;
    }
    return realMin;   // amostras antigas, sem hora do jogo: cai para o tempo real
  };
  const push = (tipo: SegTipo, a: any, b: any, km: number, v: number) => {
    const m = durMin(a, b);
    const last = segs[segs.length - 1];
    if (last && last.tipo === tipo && last.fim === a.at) {
      last.fim = b.at; last.min += m; last.km += km; last.vmax = Math.max(last.vmax, v); last.gt_fim = b.game_time_min ?? last.gt_fim;
    } else segs.push({ tipo, ini: a.at, fim: b.at, min: m, km, vmax: v, gt_ini: a.game_time_min ?? null, gt_fim: b.game_time_min ?? null });
  };
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const v = num(r.speed_kmh);
    vmax = Math.max(vmax, v);
    speed.push({ t: r.at, v: Math.round(v), lim: r.limit_kmh != null ? Math.round(num(r.limit_kmh)) : null, gt: r.game_time_min ?? null });
    const lim = num(r.limit_kmh);
    const over = lim > 0 && v > lim * (1 + tol / 100);
    if (over && !inOver) excessos.push({ t: r.at, v: Math.round(v), lim: Math.round(lim), x: r.game_x, z: r.game_z });
    inOver = over;
    if (i === 0) continue;
    const a = rows[i - 1];
    const gap = (new Date(r.at).getTime() - new Date(a.at).getTime()) / 1000;
    if (gap > GAP_S) { push('sem_sinal', a, r, 0, 0); continue; }
    let km = 0;
    if (a.odometer_km != null && r.odometer_km != null) { const d = num(r.odometer_km) - num(a.odometer_km); if (d >= 0 && d < 10) km = d; }
    else km = ((num(a.speed_kmh) + v) / 2) * (gap / 3600);
    kmTotal += km;
    const tipo: SegTipo = r.paused || a.paused ? 'pausado' : (num(a.speed_kmh) > 3 || v > 3) ? 'direcao' : 'parado';
    if (tipo === 'direcao') realDriveMin += gap / 60;
    push(tipo, a, r, km, Math.max(num(a.speed_kmh), v));
  }
  // parado por tempo suficiente (motor desligado ou não) vira descanso
  for (const s of segs) if (s.tipo === 'parado' && s.min >= restAfter) s.tipo = 'descanso';
  // junta vizinhos iguais depois da reclassificação
  const merged: Segment[] = [];
  for (const s of segs) {
    const l = merged[merged.length - 1];
    if (l && l.tipo === s.tipo) { l.fim = s.fim; l.min += s.min; l.km += s.km; l.vmax = Math.max(l.vmax, s.vmax); l.gt_fim = s.gt_fim; } else merged.push({ ...s });
  }
  const tot = { direcao: 0, parado: 0, descanso: 0, pausado: 0, sem_sinal: 0 } as Record<SegTipo, number>;
  for (const s of merged) tot[s.tipo] += s.min;
  // infrações de jornada
  const infracoes: { tipo: string; descricao: string; em: string }[] = [];
  let cont = 0, pausa = 0, contMaxSeen = 0, jornada = 0, jornadaIni: string | null = null;
  const jornadas: { ini: string; fim: string; min: number; direcao_min: number }[] = [];
  let jDir = 0;
  let lastEnd: string | null = null;
  for (const s of merged) {
    if (s.tipo === 'direcao') {
      if (pausa >= pausaMin) cont = 0;
      pausa = 0;
      cont += s.min; contMaxSeen = Math.max(contMaxSeen, cont);
      if (cont > contMax && !infracoes.some((x) => x.tipo === 'direcao_continua' && x.em === s.ini)) {
        infracoes.push({ tipo: 'direcao_continua', descricao: `Direção contínua de ${Math.round(cont)} min sem pausa de ${pausaMin} min (máximo ${contMax} min)`, em: s.ini });
      }
      if (!jornadaIni) jornadaIni = s.ini;
      jDir += s.min;
      lastEnd = s.fim;
    } else if (s.tipo === 'descanso' || s.tipo === 'parado' || s.tipo === 'pausado') {
      pausa += s.min;
      if (s.tipo === 'descanso' && s.min >= interMin && jornadaIni && lastEnd) {
        jornadas.push({ ini: jornadaIni, fim: lastEnd, min: 0, direcao_min: jDir });
        jornadaIni = null; jDir = 0; cont = 0;
      }
    }
  }
  if (jornadaIni && lastEnd) jornadas.push({ ini: jornadaIni, fim: lastEnd, min: 0, direcao_min: jDir });
  for (const j of jornadas) {
    j.min = merged.filter((s) => s.ini >= j.ini && s.fim <= j.fim && s.tipo !== 'sem_sinal').reduce((a, s) => a + s.min, 0);
    if (j.min > jornadaMax) infracoes.push({ tipo: 'jornada', descricao: `Jornada de ${Math.round(j.min)} min (máximo ${jornadaMax} min)`, em: j.ini });
  }
  for (let i = 1; i < jornadas.length; i++) {
    const gapMin = merged.filter((s) => s.ini >= jornadas[i - 1].fim && s.fim <= jornadas[i].ini).reduce((a, s) => a + s.min, 0);
    if (gapMin < interMin) infracoes.push({ tipo: 'interjornada', descricao: `Interjornada de ${Math.round(gapMin)} min (mínimo ${interMin} min)`, em: jornadas[i].ini });
  }
  for (const e of excessos) infracoes.push({ tipo: 'velocidade', descricao: `${e.v} km/h em via de ${e.lim} km/h`, em: e.t });
  const interrupcoes = merged.filter((s) => s.tipo === 'sem_sinal').map((s) => ({ ini: s.ini, fim: s.fim, min: Math.round(s.min) }));
  // série reduzida para o gráfico (até ~900 pontos)
  const step = Math.max(1, Math.ceil(speed.length / 900));
  const serie = speed.filter((_, i) => i % step === 0);
  const round = (n: number) => Math.round(n * 10) / 10;
  return {
    base, sem_dados: rows.length < 2,
    inicio: rows[0]?.at ?? null, fim: rows[rows.length - 1]?.at ?? null,
    totais: { direcao_min: round(tot.direcao), parado_min: round(tot.parado), descanso_min: round(tot.descanso), pausado_min: round(tot.pausado), sem_sinal_min: round(tot.sem_sinal),
              km: round(kmTotal), velocidade_max: Math.round(vmax), velocidade_media: realDriveMin > 0 ? Math.round(kmTotal / (realDriveMin / 60)) : null,
              direcao_continua_max_min: Math.round(contMaxSeen), excessos: excessos.length },
    segmentos: merged.map((s) => ({ ...s, min: round(s.min), km: round(s.km), vmax: Math.round(s.vmax) })),
    jornadas: jornadas.map((j) => ({ ...j, min: Math.round(j.min), direcao_min: Math.round(j.direcao_min) })),
    infracoes, interrupcoes, serie,
    regras: { base_tempo: base, direcao_continua_max_min: contMax, pausa_min: pausaMin, jornada_max_min: jornadaMax, interjornada_min: interMin, tolerancia_velocidade_pct: tol },
  };
}

export async function tachograph(q: TacoQuery, db: Db = sql) {
  const s = await allSettings();
  const cfg = s.tacografo ?? {};
  const de = q.de ? new Date(q.de) : new Date(Date.now() - 24 * 3600_000);
  const ate = q.ate ? new Date(q.ate) : new Date();
  if (ate.getTime() - de.getTime() > 31 * 86400_000) de.setTime(ate.getTime() - 31 * 86400_000);
  const rows = await db`
    SELECT at, game_x, game_z, speed_kmh::float8, limit_kmh::float8, odometer_km::float8, fuel_l::float8, game_time_min, engine, paused
      FROM telemetry_samples WHERE user_id = ${q.userId} ${q.loadId ? db`AND load_id = ${q.loadId}` : db`AND at BETWEEN ${de.toISOString()}::timestamptz AND ${ate.toISOString()}::timestamptz`}
     ORDER BY at LIMIT 50000`;
  const out = computeTacho(rows.map((r: any) => ({ ...r, at: new Date(r.at).toISOString() })), cfg);
  const eventos = await db`SELECT kind, level, title, data, origem, created_at FROM risk_events WHERE user_id = ${q.userId}
                            AND kind IN ('frenagem_brusca','excesso_velocidade','acidente','perda_comunicacao','excesso_jornada')
                            ${q.loadId ? db`AND load_id = ${q.loadId}` : db`AND created_at BETWEEN ${de.toISOString()}::timestamptz AND ${ate.toISOString()}::timestamptz`}
                            ORDER BY created_at LIMIT 500`;
  const [u] = await db`SELECT name FROM users WHERE id = ${q.userId}`;
  const [l] = q.loadId ? await db`SELECT code FROM freight_loads WHERE id = ${q.loadId}` : [null];
  return { motorista: u?.name ?? null, carga: l?.code ?? null, periodo: { de: q.loadId ? out.inicio : de.toISOString(), ate: q.loadId ? out.fim : ate.toISOString() },
           frenagens_bruscas: eventos.filter((e: any) => e.kind === 'frenagem_brusca').length, eventos, ...out,
           origem: 'telemetria do jogo (amostras a cada ~10 s; frenagem brusca medida a ~4 leituras por segundo)' };
}

// ------------------------------------------------------------------------------------------- pontuação
export const SCORE_WEIGHTS: Record<string, number> = { economia: 15, velocidade: 15, pontualidade: 15, rotas: 10, conservacao: 15, macros: 10, ocorrencias: 10, jornada: 10 };
export const SCORE_LABELS: Record<string, string> = {
  economia: 'Economia de combustível', velocidade: 'Respeito à velocidade', pontualidade: 'Pontualidade', rotas: 'Cumprimento das rotas',
  conservacao: 'Conservação do veículo e da carga', macros: 'Uso correto das macros', ocorrencias: 'Ocorrências', jornada: 'Jornada e descanso',
};
const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

/** Pontuação de 0 a 100 no período. Componentes sem dados ficam de fora (e o peso é redistribuído). */
export async function driverScore(userId: string, de: Date, ate: Date, orgId: string | null = null, db: Db = sql) {
  const D = de.toISOString(), A = ate.toISOString();
  const loads = await db`
    SELECT l.id, l.code, l.status::text AS status, l.damage_pct::float8, l.delivered_sim, o.deadline_sim, l.verification, o.distance_km::float8
      FROM freight_loads l JOIN freight_orders o ON o.id = l.order_id
     WHERE l.driver_user_id = ${userId} AND l.status = 'entregue' AND l.updated_at BETWEEN ${D}::timestamptz AND ${A}::timestamptz
       ${orgId ? db`AND l.carrier_org_id = ${orgId}` : db``}`;
  const risks = await db`SELECT kind, level FROM risk_events WHERE user_id = ${userId} AND created_at BETWEEN ${D}::timestamptz AND ${A}::timestamptz AND status <> 'descartado'`;
  const [tel] = await db`SELECT COUNT(*)::int AS n, (MAX(odometer_km) - MIN(odometer_km))::float8 AS km FROM telemetry_samples
                          WHERE user_id = ${userId} AND at BETWEEN ${D}::timestamptz AND ${A}::timestamptz AND odometer_km IS NOT NULL`;
  const km = num(tel?.km);
  const comp: Record<string, { valor: number | null; detalhe: string }> = {};
  // economia: consumo médio (L/100 km) da telemetria contra a referência configurável
  const s = await allSettings();
  const ref = num(s.frota?.consumo_referencia_l_100km ?? 38);
  const [fuel] = await db`
    WITH x AS (SELECT fuel_l::float8 AS f, LAG(fuel_l::float8) OVER (ORDER BY at) AS pf FROM telemetry_samples
                WHERE user_id = ${userId} AND at BETWEEN ${D}::timestamptz AND ${A}::timestamptz AND fuel_l IS NOT NULL)
    SELECT COALESCE(SUM(CASE WHEN pf > f AND pf - f < 20 THEN pf - f ELSE 0 END), 0)::float8 AS usado FROM x`;
  if (km >= 20 && num(fuel?.usado) > 0) {
    const l100 = (num(fuel.usado) / km) * 100;
    comp.economia = { valor: clamp(100 - Math.max(0, (l100 - ref) / ref) * 200), detalhe: `${l100.toFixed(1)} L/100 km (referência ${ref})` };
  } else comp.economia = { valor: null, detalhe: 'Sem telemetria suficiente no período' };
  const count = (k: string) => risks.filter((r: any) => r.kind === k).length;
  const per100 = (n: number) => (km > 0 ? (n / km) * 100 : n);
  comp.velocidade = tel?.n > 10 ? { valor: clamp(100 - per100(count('excesso_velocidade')) * 25 - per100(count('frenagem_brusca')) * 10),
    detalhe: `${count('excesso_velocidade')} excesso(s) e ${count('frenagem_brusca')} frenagem(ns) brusca(s) em ${Math.round(km)} km` } : { valor: null, detalhe: 'Sem telemetria no período' };
  if (loads.length) {
    const noPrazo = loads.filter((l: any) => !l.deadline_sim || !l.delivered_sim || new Date(l.delivered_sim) <= new Date(l.deadline_sim)).length;
    comp.pontualidade = { valor: clamp((noPrazo / loads.length) * 100), detalhe: `${noPrazo} de ${loads.length} entrega(s) no prazo` };
    const dmg = loads.reduce((a: number, l: any) => a + num(l.damage_pct), 0) / loads.length;
    comp.conservacao = { valor: clamp(100 - dmg * 8 - count('acidente') * 25), detalhe: `Avaria média ${dmg.toFixed(1)}% · ${count('acidente')} acidente(s)` };
    const mand = await db`SELECT code FROM tracker_macros WHERE active AND obrigatoria AND (org_id IS NULL ${orgId ? db`OR org_id = ${orgId}` : db``})`;
    const codes = [...new Set(mand.map((m: any) => m.code))].filter((c) => !['inicio_jornada', 'fim_jornada'].includes(c as string));
    if (codes.length) {
      const done = await db`SELECT load_id, COUNT(DISTINCT code)::int AS n FROM tracker_macro_events WHERE load_id IN ${db(loads.map((l: any) => l.id))} AND code IN ${db(codes)} GROUP BY load_id`;
      const sum = done.reduce((a: number, d: any) => a + Math.min(codes.length, d.n), 0);
      comp.macros = { valor: clamp((sum / (codes.length * loads.length)) * 100), detalhe: `${sum} de ${codes.length * loads.length} macros obrigatórias registradas` };
    } else comp.macros = { valor: null, detalhe: 'Nenhuma macro obrigatória configurada' };
  } else {
    for (const k of ['pontualidade', 'conservacao', 'macros']) comp[k] = { valor: null, detalhe: 'Nenhuma entrega no período' };
  }
  comp.rotas = loads.length || tel?.n > 10 ? { valor: clamp(100 - count('desvio_rota') * 15 - count('area_restrita') * 25 - count('parada_nao_autorizada') * 10),
    detalhe: `${count('desvio_rota')} desvio(s), ${count('area_restrita')} área(s) restrita(s), ${count('parada_nao_autorizada')} parada(s) não autorizada(s)` } : { valor: null, detalhe: 'Sem viagens no período' };
  const peso: Record<string, number> = { amarelo: 3, laranja: 8, vermelho: 20, verde: 0 };
  const occ = risks.filter((r: any) => !['frenagem_brusca', 'excesso_velocidade', 'chegada_autorizada'].includes(r.kind));
  comp.ocorrencias = loads.length || tel?.n > 10 ? { valor: clamp(100 - occ.reduce((a: number, r: any) => a + (peso[r.level] ?? 0), 0)), detalhe: `${occ.length} ocorrência(s)` }
    : { valor: null, detalhe: 'Sem atividade no período' };
  comp.jornada = tel?.n > 10 ? { valor: clamp(100 - count('excesso_jornada') * 20), detalhe: `${count('excesso_jornada')} excesso(s) de jornada` } : { valor: null, detalhe: 'Sem telemetria no período' };
  let tw = 0, ts = 0;
  for (const [k, w] of Object.entries(SCORE_WEIGHTS)) if (comp[k]?.valor != null) { tw += w; ts += w * (comp[k].valor as number); }
  return { score: tw ? Math.round(ts / tw) : null, componentes: Object.fromEntries(Object.entries(comp).map(([k, c]) => [k, { ...c, label: SCORE_LABELS[k], peso: SCORE_WEIGHTS[k] }])),
           entregas: loads.length, km: Math.round(km), sem_dados: !tw };
}

/** Bonificação por faixa de pontuação definida pela transportadora: [{min, onc}] — vale a maior faixa atingida. */
export function bonusFor(score: number | null, bonus: any): number {
  if (score == null || !bonus?.ativo || !Array.isArray(bonus.faixas)) return 0;
  const f = [...bonus.faixas].filter((x: any) => score >= num(x.min)).sort((a: any, b: any) => num(b.min) - num(a.min))[0];
  return f ? Math.round(num(f.onc) * 100) : 0;
}
