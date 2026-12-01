// Assistente agronômico (simulação): lê os dados registrados de cada talhão e sugere o manejo — sem executar nada.
// As fórmulas são simplificadas para o jogo e os custos usam os preços VIRTUAIS da economia (ONC).
import { PROBLEM_BY_CODE } from '../../../shared/agro-problems';
import { sql } from '../db';
import { inPlantingWindow } from '../engine/agro';

export interface Rec { prioridade: 'alta' | 'media' | 'baixa'; titulo: string; detalhe: string; op?: string; produto?: string; custo_ha?: number; custo_total?: number }
const GRASSES = ['milho_1', 'milho_2', 'sorgo', 'trigo', 'cevada', 'aveia', 'arroz', 'milheto', 'cana'];
const LOSS: Record<string, number> = { daninha: 0.35, praga: 0.3, doenca: 0.35 };
const r1 = (x: number) => Math.round(x * 10) / 10;

export async function farmAgronomy(orgId: string, simNow: Date) {
  const fields = await sql`
    SELECT f.id, f.name, f.area_ha::float8 AS area, f.state::text AS state, f.ph::float8 AS ph, f.fertility::float8 AS fert, f.compaction::float8 AS comp,
           f.soil_moisture_pct::float8 AS sm, f.n_kg_ha::float8 AS n, f.p_mg_dm3::float8 AS p, f.k_mg_dm3::float8 AS k, f.organic_matter_pct::float8 AS mo,
           f.weeds::float8 AS weeds, f.pests::float8 AS pests, f.diseases::float8 AS diseases, f.problems, f.polygon, f.crop_history,
           p.name AS property, c.uf, c.name AS city,
           pl.progress_pct::float8 AS progress, pl.expected_yield_t_ha::float8 AS yield_t_ha, cr.code AS crop_code, cr.name AS crop, pr.current_price::float8 AS crop_price,
           (SELECT o.op_code FROM field_operations o WHERE o.field_id = f.id AND o.status IN ('em_andamento','pausada_clima','aguardando_insumo') LIMIT 1) AS op_running
      FROM fields f JOIN properties p ON p.id = f.property_id JOIN cities c ON c.id = p.city_id
      LEFT JOIN plantings pl ON pl.field_id = f.id AND pl.status = 'ativa' LEFT JOIN crops cr ON cr.id = pl.crop_id LEFT JOIN products pr ON pr.id = cr.product_id
     WHERE COALESCE(p.tenant_org_id, p.org_id) = ${orgId} ORDER BY p.name, f.name`;
  const prices = Object.fromEntries((await sql`SELECT code, current_price::float8 AS p FROM products`).map((x: any) => [x.code, x.p]));
  const ops = Object.fromEntries((await sql`SELECT code, name, default_product_code, default_dose::float8 AS dose FROM operation_types`).map((x: any) => [x.code, x]));
  const crops = await sql`SELECT c.code, c.name, c.planting_windows, c.yield_ref_t_ha::float8 AS y, c.seed_rate_kg_ha::float8 AS seed, c.cycle_days, c.season,
                                 pr.current_price::float8 AS price, sp.current_price::float8 AS seed_price, sp.code AS seed_code
                            FROM crops c LEFT JOIN products pr ON pr.id = c.product_id LEFT JOIN products sp ON sp.id = c.seed_product_id WHERE c.active`;
  const opCost = (code: string) => { const o = ops[code]; return o?.default_product_code && o.dose ? o.dose * (prices[o.default_product_code] ?? 0) : 0; };

  const out = fields.map((f: any) => {
    const recs: Rec[] = [];
    const add = (r: Rec) => recs.push({ ...r, custo_total: r.custo_ha != null ? Math.round(r.custo_ha * f.area) : undefined });
    const problems = (f.problems ?? []).map((p: any) => {
      const info = PROBLEM_BY_CODE[p.code];
      return info ? { ...p, name: info.name, kind: info.kind, damage: info.damage, control: info.control, perda_estimada_pct: r1((p.nivel / 100) * LOSS[info.kind] * 100) } : null;
    }).filter(Boolean);
    // 1) pragas, doenças e daninhas
    for (const p of problems) {
      if (p.nivel < 30) continue;
      const cost = r1(opCost(p.control.op));
      add({ prioridade: p.nivel >= 50 ? 'alta' : 'media', titulo: `${p.name}: ${p.control.op === 'capina_mecanica' ? 'capina mecânica ou herbicida' : `aplicar ${ops[p.control.op]?.name?.replace('Aplicação de ', '') ?? p.control.op}`}`,
            detalhe: `${p.damage} Perda estimada se nada for feito: até ${p.perda_estimada_pct}% da produtividade. ${p.control.note}`, op: p.control.op, produto: p.control.product, custo_ha: cost || undefined });
    }
    // 2) acidez: calagem (fórmula simplificada do jogo: elevar o pH para 6,0)
    if (f.ph < 5.5) {
      const nc = r1(Math.max(0.5, (6.0 - f.ph) * 2.2));
      add({ prioridade: f.ph < 5.0 ? 'alta' : 'media', titulo: `Calagem: ${nc} t/ha de calcário`, op: 'calagem', produto: 'calcario', custo_ha: r1(nc * 1000 * (prices.calcario ?? 0)),
            detalhe: `pH ${f.ph.toFixed(1)} (ácido). Corrigir antes do próximo plantio libera nutrientes e aumenta a produtividade.${f.progress != null ? ' Com lavoura no campo, faça depois da colheita.' : ''}` });
    }
    // 3) nutrientes
    if (f.p < 15) { const dose = Math.round((15 - f.p) * 12 + 60); add({ prioridade: f.p < 8 ? 'alta' : 'media', titulo: `Fósforo baixo: ~${dose} kg/ha de MAP`, op: 'adubacao', produto: 'map', custo_ha: r1(dose * (prices.map ?? 0)), detalhe: `P = ${f.p.toFixed(1)} mg/dm³. Fósforo baixo limita raízes e produtividade.` }); }
    if (f.k < 60) { const dose = Math.round((60 - f.k) * 1.6 + 40); add({ prioridade: f.k < 40 ? 'alta' : 'media', titulo: `Potássio baixo: ~${dose} kg/ha de KCl`, op: 'adubacao', produto: 'kcl', custo_ha: r1(dose * (prices.kcl ?? 0)), detalhe: `K = ${f.k.toFixed(0)} mg/dm³.` }); }
    if (f.crop_code && GRASSES.includes(f.crop_code) && f.n < 40 && (f.progress ?? 0) < 60) { const dose = Math.round((60 - f.n) * 2.2); add({ prioridade: 'media', titulo: `Nitrogênio em cobertura: ~${dose} kg/ha de ureia`, op: 'adubacao_cobertura', produto: 'ureia', custo_ha: r1(dose * (prices.ureia ?? 0)), detalhe: `${f.crop} precisa de nitrogênio no desenvolvimento (N = ${f.n.toFixed(0)} kg/ha).` }); }
    // 4) solo
    if (f.comp > 60 && !f.crop_code) add({ prioridade: 'media', titulo: 'Solo compactado: subsolagem', op: 'subsolagem', detalhe: `Compactação ${f.comp.toFixed(0)}/100: raízes rasas e menos água disponível.` });
    if (f.sm < 25 && f.crop_code) add({ prioridade: f.sm < 15 ? 'alta' : 'media', titulo: 'Falta de água no solo', op: 'irrigacao', detalhe: `Umidade estimada ${f.sm.toFixed(0)}%. Se houver pivô, irrigue; sem pivô, acompanhe a previsão de chuva.` });
    // 5) ciclo
    if (f.progress != null && f.progress >= 100) add({ prioridade: 'alta', titulo: `${f.crop} pronta: colher`, op: 'colheita', detalhe: `Produtividade prevista ${f.yield_t_ha?.toFixed(2)} t/ha (estimativa). Atrasar a colheita aumenta perdas e risco de chuva.` });
    // sugestão de culturas para áreas livres (janela da UF neste dia)
    let sugestoes: any[] = [];
    if (!f.crop_code) {
      sugestoes = crops.map((c: any) => {
        const win = inPlantingWindow(c.planting_windows ?? [], f.uf, simNow);
        const receita = c.y * 1000 * (c.price ?? 0), semente = c.seed * (c.seed_price ?? 0);
        return { code: c.code, name: c.name, janela_ok: win.ok, janela: win.janela, receita_ha: Math.round(receita), semente_ha: Math.round(semente), margem_indicativa_ha: Math.round(receita - semente), ciclo_dias: c.cycle_days };
      }).filter((x: any) => x.janela_ok && x.receita_ha > 0).sort((a: any, b: any) => b.margem_indicativa_ha - a.margem_indicativa_ha).slice(0, 3);
      if (sugestoes.length) add({ prioridade: 'baixa', titulo: `Plantar agora: ${sugestoes.map((x) => x.name).join(', ')}`, op: ['preparado', 'gradeado', 'corrigido', 'arado', 'palhada'].includes(f.state) ? 'plantio_direto' : 'gradagem',
        detalhe: `Culturas dentro da janela de plantio em ${f.uf} hoje, ordenadas pela margem indicativa (receita esperada − semente, preços virtuais).` });
      else add({ prioridade: 'baixa', titulo: 'Fora da janela de plantio', detalhe: `Nenhuma cultura do catálogo está na janela de ${f.uf} hoje. Aproveite para corrigir o solo.` });
    }
    const hist = (f.crop_history ?? []) as any[];
    const order = { alta: 0, media: 1, baixa: 2 };
    return {
      id: f.id, name: f.name, property: f.property, area_ha: f.area, state: f.state, crop: f.crop, crop_code: f.crop_code, progress: f.progress, yield_t_ha: f.yield_t_ha,
      op_running: f.op_running, polygon: f.polygon, weeds: f.weeds, pests: f.pests, diseases: f.diseases, problems,
      solo: { ph: f.ph, fertilidade: f.fert, compactacao: f.comp, umidade: f.sm, n: f.n, p: f.p, k: f.k, mo: f.mo, calagem_t_ha: f.ph < 5.5 ? r1(Math.max(0.5, (6.0 - f.ph) * 2.2)) : 0 },
      produtividade_media_t_ha: hist.length ? r1(hist.reduce((s, h) => s + Number(h.produtividade_t_ha ?? 0), 0) / hist.length) : null, colheitas: hist.length,
      receita_prevista: f.crop_price && f.yield_t_ha ? Math.round(f.yield_t_ha * 1000 * f.area * f.crop_price) : null,
      recomendacoes: recs.sort((a, b) => order[a.prioridade] - order[b.prioridade]), sugestoes,
    };
  });
  return {
    fields: out,
    resumo: { talhoes: out.length, com_alerta: out.filter((f) => f.recomendacoes.some((r) => r.prioridade === 'alta')).length,
              problemas: out.reduce((s, f) => s + f.problems.filter((p: any) => p.nivel >= 50).length, 0) },
    aviso: 'Recomendações da simulação, com fórmulas simplificadas e preços virtuais. Não use como recomendação agronômica real.',
  };
}
