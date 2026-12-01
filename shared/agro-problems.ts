// Pragas, doenças e plantas daninhas com nome (simulação). O servidor guarda, por talhão, o nível geral de pragas,
// doenças e daninhas (0–100); aqui esse nível é repartido entre os problemas que fazem sentido para a cultura e
// para o clima do momento. Os textos são simplificados para o jogo — não são recomendação agronômica real.
export type ProblemKind = 'praga' | 'doenca' | 'daninha';
export interface Wx { rain_mm: number; tmax: number; tmin: number }
export interface Problem {
  code: string; name: string; kind: ProblemKind; crops: string[] | '*';
  /** 0..2: quanto o clima/fase favorece o problema */
  favor: (w: Wx, progress: number) => number;
  damage: string; control: { op: 'fungicida' | 'inseticida' | 'herbicida' | 'capina_mecanica'; product: string; note: string };
}
const between = (x: number, a: number, b: number) => (x >= a && x <= b ? 1 : 0);
const SOJA = ['soja'], MILHO = ['milho_1', 'milho_2'];
export const PROBLEMS: Problem[] = [
  // doenças
  { code: 'ferrugem_asiatica', name: 'Ferrugem-asiática', kind: 'doenca', crops: SOJA, favor: (w, p) => (w.rain_mm > 5 ? 1.2 : 0.4) + between((w.tmin + w.tmax) / 2, 18, 28) * 0.6 + (p > 0.4 ? 0.3 : 0),
    damage: 'Desfolha precoce da soja: grãos menores e queda forte de produtividade.', control: { op: 'fungicida', product: 'fungicida', note: 'Fungicida assim que aparecer; repetir conforme a pressão.' } },
  { code: 'mancha_alvo', name: 'Mancha-alvo', kind: 'doenca', crops: ['soja', 'algodao'], favor: (w) => (w.rain_mm > 3 ? 1 : 0.4) + (w.tmax > 25 ? 0.4 : 0),
    damage: 'Manchas nas folhas e desfolha; reduz o enchimento dos grãos.', control: { op: 'fungicida', product: 'fungicida', note: 'Fungicida preventivo em clima úmido.' } },
  { code: 'mofo_branco', name: 'Mofo-branco', kind: 'doenca', crops: ['soja', 'feijao', 'girassol', 'canola'], favor: (w) => (w.rain_mm > 5 ? 1 : 0.2) + (w.tmax < 25 ? 0.7 : 0),
    damage: 'Podridão das hastes em clima frio e úmido; plantas morrem em reboleiras.', control: { op: 'fungicida', product: 'fungicida', note: 'Fungicida no florescimento; palhada ajuda a prevenir.' } },
  { code: 'cercosporiose', name: 'Cercosporiose', kind: 'doenca', crops: [...MILHO, 'sorgo'], favor: (w) => (w.rain_mm > 3 ? 1 : 0.5) + (w.tmax > 24 ? 0.3 : 0),
    damage: 'Lesões nas folhas do milho que reduzem a área verde e o peso dos grãos.', control: { op: 'fungicida', product: 'fungicida', note: 'Fungicida entre o pré-pendoamento e o pendoamento.' } },
  { code: 'brusone', name: 'Brusone', kind: 'doenca', crops: ['arroz', 'trigo', 'cevada', 'aveia'], favor: (w) => (w.rain_mm > 3 ? 1.1 : 0.3) + between(w.tmax, 20, 30) * 0.4,
    damage: 'Ataca folhas e espigas/panículas; grãos chochos.', control: { op: 'fungicida', product: 'fungicida', note: 'Fungicida preventivo no espigamento.' } },
  { code: 'giberela', name: 'Giberela', kind: 'doenca', crops: ['trigo', 'cevada', 'aveia'], favor: (w, p) => (w.rain_mm > 5 ? 1.2 : 0.2) + (p > 0.5 && p < 0.8 ? 0.6 : 0),
    damage: 'Espigas branqueadas e grãos com micotoxinas: perde qualidade.', control: { op: 'fungicida', product: 'fungicida', note: 'Fungicida no florescimento com chuva.' } },
  { code: 'ramularia', name: 'Mancha de ramulária', kind: 'doenca', crops: ['algodao'], favor: (w) => (w.rain_mm > 2 ? 1 : 0.4) + (w.tmax < 30 ? 0.3 : 0),
    damage: 'Desfolha do algodoeiro e queda de capulhos.', control: { op: 'fungicida', product: 'fungicida', note: 'Fungicida desde os primeiros sintomas.' } },
  { code: 'ferrugem_cafe', name: 'Ferrugem do cafeeiro', kind: 'doenca', crops: ['cafe'], favor: (w) => (w.rain_mm > 3 ? 1 : 0.4) + between(w.tmax, 21, 28) * 0.5,
    damage: 'Queda de folhas do café e menor produção na safra seguinte.', control: { op: 'fungicida', product: 'fungicida', note: 'Fungicida no período chuvoso.' } },
  // pragas
  { code: 'lagarta_cartucho', name: 'Lagarta-do-cartucho', kind: 'praga', crops: [...MILHO, 'sorgo', 'milheto', 'algodao'], favor: (w, p) => (w.tmax > 27 ? 1.2 : 0.5) + (p < 0.5 ? 0.5 : 0),
    damage: 'Come o cartucho do milho novo; plantas atrasam e espigas ficam menores.', control: { op: 'inseticida', product: 'inseticida', note: 'Inseticida no início do ataque (folhas raspadas).' } },
  { code: 'percevejos', name: 'Percevejos', kind: 'praga', crops: ['soja', 'feijao', 'milho_2', 'trigo'], favor: (w, p) => (p > 0.45 ? 1.2 : 0.3) + (w.tmax > 26 ? 0.4 : 0),
    damage: 'Sugam vagens e grãos: grãos chochos, manchados e mais leves.', control: { op: 'inseticida', product: 'inseticida', note: 'Inseticida do enchimento de grãos até a maturação.' } },
  { code: 'mosca_branca', name: 'Mosca-branca', kind: 'praga', crops: ['soja', 'feijao', 'algodao'], favor: (w) => (w.rain_mm < 1 ? 1.1 : 0.3) + (w.tmax > 29 ? 0.6 : 0),
    damage: 'Suga a seiva e transmite viroses; pior em tempo quente e seco.', control: { op: 'inseticida', product: 'inseticida', note: 'Inseticida e manejo da população no entorno.' } },
  { code: 'helicoverpa', name: 'Lagarta helicoverpa', kind: 'praga', crops: ['soja', 'algodao', 'milho_1', 'feijao'], favor: (w, p) => (w.tmax > 26 ? 0.9 : 0.4) + (p > 0.3 && p < 0.8 ? 0.5 : 0),
    damage: 'Ataca flores, vagens e maçãs: perda direta de produção.', control: { op: 'inseticida', product: 'inseticida', note: 'Inseticida no início da infestação.' } },
  { code: 'cigarrinha_milho', name: 'Cigarrinha-do-milho', kind: 'praga', crops: MILHO, favor: (w, p) => (w.tmax > 27 ? 1 : 0.4) + (p < 0.4 ? 0.6 : 0),
    damage: 'Transmite enfezamentos: plantas pequenas e espigas falhadas.', control: { op: 'inseticida', product: 'inseticida', note: 'Inseticida nas fases iniciais.' } },
  { code: 'bicudo', name: 'Bicudo-do-algodoeiro', kind: 'praga', crops: ['algodao'], favor: (w, p) => 0.8 + (p > 0.35 ? 0.6 : 0) + (w.tmax > 26 ? 0.2 : 0),
    damage: 'Perfura botões florais e maçãs do algodão.', control: { op: 'inseticida', product: 'inseticida', note: 'Inseticida em bordaduras e no florescimento.' } },
  { code: 'broca_cafe', name: 'Broca-do-café', kind: 'praga', crops: ['cafe'], favor: (w, p) => 0.7 + (p > 0.5 ? 0.7 : 0),
    damage: 'Perfura os frutos: perda de peso e de qualidade da bebida.', control: { op: 'inseticida', product: 'inseticida', note: 'Controle na fase de trânsito da broca.' } },
  { code: 'broca_cana', name: 'Broca-da-cana', kind: 'praga', crops: ['cana'], favor: (w) => 0.8 + (w.tmax > 26 ? 0.5 : 0),
    damage: 'Galerias nos colmos: menos açúcar e plantas quebradas.', control: { op: 'inseticida', product: 'inseticida', note: 'Controle (simulado) com inseticida.' } },
  // daninhas
  { code: 'buva', name: 'Buva', kind: 'daninha', crops: '*', favor: (w) => 0.9 + (w.tmax < 28 ? 0.3 : 0),
    damage: 'Compete por água e luz; difícil de controlar quando grande.', control: { op: 'herbicida', product: 'herbicida_seletivo', note: 'Herbicida com a planta pequena; na entressafra, dessecação.' } },
  { code: 'capim_amargoso', name: 'Capim-amargoso', kind: 'daninha', crops: '*', favor: (w) => 0.9 + (w.rain_mm > 2 ? 0.3 : 0),
    damage: 'Forma touceiras que abafam a lavoura e atrapalham a colheita.', control: { op: 'herbicida', product: 'herbicida_seletivo', note: 'Herbicida no começo; touceiras grandes exigem mais de uma aplicação.' } },
  { code: 'caruru', name: 'Caruru', kind: 'daninha', crops: '*', favor: (w) => 0.8 + (w.tmax > 27 ? 0.5 : 0),
    damage: 'Cresce rápido no calor e sombreia a cultura.', control: { op: 'capina_mecanica', product: 'herbicida_seletivo', note: 'Capina mecânica ou herbicida pós-emergente.' } },
  { code: 'pe_de_galinha', name: 'Capim pé-de-galinha', kind: 'daninha', crops: '*', favor: (w) => 0.7 + (w.rain_mm > 1 ? 0.3 : 0),
    damage: 'Compete no início do ciclo; reduz o estande.', control: { op: 'herbicida', product: 'herbicida_seletivo', note: 'Herbicida pós-emergente.' } },
  { code: 'trapoeraba', name: 'Trapoeraba', kind: 'daninha', crops: '*', favor: (w) => 0.6 + (w.rain_mm > 3 ? 0.5 : 0),
    damage: 'Gosta de umidade e sombra; dificulta a colheita.', control: { op: 'capina_mecanica', product: 'herbicida_seletivo', note: 'Capina mecânica ou herbicida.' } },
];
export const PROBLEM_BY_CODE = Object.fromEntries(PROBLEMS.map((p) => [p.code, p]));

const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967295; };

/**
 * Reparte os níveis gerais do talhão (0–100) entre os problemas com nome que fazem sentido para a cultura e o clima.
 * Devolve só os que têm nível relevante (≥ 8), do mais grave para o menos grave.
 */
export function namedProblems(fieldId: string, crop: string | null, levels: { weeds: number; pests: number; diseases: number }, w: Wx, progress = 0.5): { code: string; nivel: number }[] {
  const out: { code: string; nivel: number }[] = [];
  const byKind: Record<ProblemKind, number> = { daninha: levels.weeds, praga: crop ? levels.pests : 0, doenca: crop ? levels.diseases : 0 };
  for (const kind of ['doenca', 'praga', 'daninha'] as ProblemKind[]) {
    const total = byKind[kind];
    if (total < 8) continue;
    const list = PROBLEMS.filter((p) => p.kind === kind && (p.crops === '*' || (crop != null && p.crops.includes(crop))));
    if (!list.length) continue;
    const weights = list.map((p) => Math.max(0.05, p.favor(w, progress)) * (0.55 + hash(`${fieldId}:${p.code}`)));
    const max = Math.max(...weights);
    // o mais favorecido carrega o nível do talhão; os demais, proporcionalmente
    list.forEach((p, i) => { const n = Math.round(total * (weights[i] / max)); if (n >= 8) out.push({ code: p.code, nivel: Math.min(100, n) }); });
  }
  return out.sort((a, b) => b.nivel - a.nivel).slice(0, 6);
}
