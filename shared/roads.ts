// Malha rodoviária SIMPLIFICADA do mundo ONOOBI — usada pelo GPS do app, pelo cálculo de distância
// dos fretes e pelo copiloto. Cidades e rodovias reais, com coordenadas APROXIMADAS e traçado
// esquemático gerado (curvas determinísticas). Não é base cartográfica oficial e não serve para
// navegação real. Postos, oficinas e pontos de parada são FICTÍCIOS.
// Módulo puro (sem dependências): roda no servidor (Bun) e no navegador.

export type LatLon = [number, number];
export interface RNode { id: string; name: string; uf: string; lat: number; lon: number }

export function slug(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}
const N = (name: string, uf: string, lat: number, lon: number): RNode => ({ id: `${slug(name)}-${uf.toLowerCase()}`, name, uf, lat, lon });

export const NODES: RNode[] = [
  // cidades do mundo ONOOBI
  N('Sorriso', 'MT', -12.5425, -55.7211), N('Lucas do Rio Verde', 'MT', -13.05, -55.9042), N('Sinop', 'MT', -11.8604, -55.5091),
  N('Rondonópolis', 'MT', -16.4673, -54.6372), N('Primavera do Leste', 'MT', -15.56, -54.2967), N('Cuiabá', 'MT', -15.6014, -56.0979),
  N('Rio Verde', 'GO', -17.7923, -50.9192), N('Jataí', 'GO', -17.8814, -51.7144), N('Dourados', 'MS', -22.2211, -54.8056),
  N('Cascavel', 'PR', -24.9555, -53.4552), N('Ponta Grossa', 'PR', -25.0945, -50.1633), N('Paranaguá', 'PR', -25.5163, -48.5225),
  N('Chapecó', 'SC', -27.1004, -52.6152), N('Passo Fundo', 'RS', -28.262, -52.4064), N('Rio Grande', 'RS', -32.035, -52.0986),
  N('Uberlândia', 'MG', -18.9186, -48.2772), N('Santos', 'SP', -23.9608, -46.3336), N('Ribeirão Preto', 'SP', -21.1775, -47.8103),
  N('Luís Eduardo Magalhães', 'BA', -12.0961, -45.7866), N('Balsas', 'MA', -7.5325, -46.0356), N('São Luís', 'MA', -2.5307, -44.3068),
  N('Barcarena', 'PA', -1.5058, -48.6258), N('Itaituba', 'PA', -4.2761, -55.9836),
  // entroncamentos e cidades de passagem
  N('Nova Mutum', 'MT', -13.83, -56.08), N('Guarantã do Norte', 'MT', -9.96, -54.91), N('Novo Progresso', 'PA', -7.05, -55.42),
  N('Rurópolis', 'PA', -4.09, -54.91), N('Alto Araguaia', 'MT', -17.31, -53.22), N('Mineiros', 'GO', -17.57, -52.55),
  N('Coxim', 'MS', -18.51, -54.76), N('Campo Grande', 'MS', -20.46, -54.62), N('Rio Brilhante', 'MS', -21.8, -54.55),
  N('Naviraí', 'MS', -23.06, -54.19), N('Guaíra', 'PR', -24.08, -54.26), N('Guarapuava', 'PR', -25.39, -51.46),
  N('Curitiba', 'PR', -25.43, -49.27), N('Pato Branco', 'PR', -26.23, -52.67), N('Erechim', 'RS', -27.63, -52.27),
  N('Soledade', 'RS', -28.82, -52.51), N('Porto Alegre', 'RS', -30.03, -51.23), N('Pelotas', 'RS', -31.77, -52.34),
  N('Itumbiara', 'GO', -18.42, -49.22), N('Uberaba', 'MG', -19.75, -47.93), N('Campinas', 'SP', -22.91, -47.06),
  N('São Paulo', 'SP', -23.55, -46.63), N('Registro', 'SP', -24.49, -47.84), N('Barra do Garças', 'MT', -15.89, -52.26),
  N('Goiânia', 'GO', -16.68, -49.25), N('Brasília', 'DF', -15.79, -47.88), N('Cristalina', 'GO', -16.77, -47.61),
  N('Catalão', 'GO', -18.17, -47.95), N('Posse', 'GO', -14.09, -46.37), N('Barreiras', 'BA', -12.15, -45.0),
  N('Formosa do Rio Preto', 'BA', -11.05, -45.19), N('Estreito', 'MA', -6.56, -47.45), N('Açailândia', 'MA', -4.95, -47.5),
  N('Paragominas', 'PA', -2.99, -47.35), N('Belém', 'PA', -1.46, -48.49), N('Santa Inês', 'MA', -3.67, -45.38),
];

/** [nó A, nó B, rodovia] — ligações aproximadas, rótulos simplificados. */
export const ROADS: [string, string, string][] = [
  ['sinop-mt', 'sorriso-mt', 'BR-163'], ['sorriso-mt', 'lucas-do-rio-verde-mt', 'BR-163'], ['lucas-do-rio-verde-mt', 'nova-mutum-mt', 'BR-163'],
  ['nova-mutum-mt', 'cuiaba-mt', 'BR-163'], ['sinop-mt', 'guaranta-do-norte-mt', 'BR-163'], ['guaranta-do-norte-mt', 'novo-progresso-pa', 'BR-163'],
  ['novo-progresso-pa', 'ruropolis-pa', 'BR-163'], ['ruropolis-pa', 'itaituba-pa', 'BR-230'], ['cuiaba-mt', 'rondonopolis-mt', 'BR-163/364'],
  ['cuiaba-mt', 'primavera-do-leste-mt', 'BR-070'], ['primavera-do-leste-mt', 'rondonopolis-mt', 'MT-130'], ['primavera-do-leste-mt', 'barra-do-garcas-mt', 'BR-070'],
  ['barra-do-garcas-mt', 'goiania-go', 'BR-070'], ['rondonopolis-mt', 'alto-araguaia-mt', 'BR-364'], ['alto-araguaia-mt', 'mineiros-go', 'BR-364'],
  ['mineiros-go', 'jatai-go', 'BR-364'], ['jatai-go', 'rio-verde-go', 'BR-060'], ['rio-verde-go', 'goiania-go', 'BR-060'],
  ['goiania-go', 'brasilia-df', 'BR-060'], ['rio-verde-go', 'itumbiara-go', 'BR-452'], ['itumbiara-go', 'uberlandia-mg', 'BR-452'],
  ['goiania-go', 'itumbiara-go', 'BR-153'], ['uberlandia-mg', 'uberaba-mg', 'BR-050'], ['brasilia-df', 'cristalina-go', 'BR-040'],
  ['cristalina-go', 'catalao-go', 'BR-050'], ['catalao-go', 'uberlandia-mg', 'BR-050'], ['uberaba-mg', 'ribeirao-preto-sp', 'SP-330'],
  ['ribeirao-preto-sp', 'campinas-sp', 'SP-330'], ['campinas-sp', 'sao-paulo-sp', 'SP-348'], ['sao-paulo-sp', 'santos-sp', 'SP-150'],
  ['rondonopolis-mt', 'coxim-ms', 'BR-163'], ['coxim-ms', 'campo-grande-ms', 'BR-163'], ['campo-grande-ms', 'rio-brilhante-ms', 'BR-163'],
  ['rio-brilhante-ms', 'dourados-ms', 'BR-163'], ['dourados-ms', 'navirai-ms', 'BR-163'], ['navirai-ms', 'guaira-pr', 'BR-163'],
  ['guaira-pr', 'cascavel-pr', 'BR-163'], ['cascavel-pr', 'guarapuava-pr', 'BR-277'], ['guarapuava-pr', 'ponta-grossa-pr', 'BR-373'],
  ['ponta-grossa-pr', 'curitiba-pr', 'BR-376'], ['curitiba-pr', 'paranagua-pr', 'BR-277'], ['curitiba-pr', 'registro-sp', 'BR-116'],
  ['registro-sp', 'sao-paulo-sp', 'BR-116'], ['cascavel-pr', 'pato-branco-pr', 'BR-158'], ['pato-branco-pr', 'chapeco-sc', 'BR-480'],
  ['chapeco-sc', 'erechim-rs', 'BR-480'], ['erechim-rs', 'passo-fundo-rs', 'BR-153'], ['passo-fundo-rs', 'soledade-rs', 'BR-386'],
  ['soledade-rs', 'porto-alegre-rs', 'BR-386'], ['porto-alegre-rs', 'pelotas-rs', 'BR-116'], ['pelotas-rs', 'rio-grande-rs', 'BR-392'],
  ['brasilia-df', 'posse-go', 'BR-020'], ['posse-go', 'luis-eduardo-magalhaes-ba', 'BR-020'], ['luis-eduardo-magalhaes-ba', 'barreiras-ba', 'BR-242'],
  ['barreiras-ba', 'formosa-do-rio-preto-ba', 'BR-135'], ['formosa-do-rio-preto-ba', 'balsas-ma', 'MA-006'], ['balsas-ma', 'estreito-ma', 'BR-230'],
  ['estreito-ma', 'acailandia-ma', 'BR-010'], ['acailandia-ma', 'paragominas-pa', 'BR-010'], ['paragominas-pa', 'belem-pa', 'BR-010'],
  ['belem-pa', 'barcarena-pa', 'PA-483'], ['acailandia-ma', 'santa-ines-ma', 'BR-222'], ['santa-ines-ma', 'sao-luis-ma', 'BR-135'],
];

export const ROAD_FACTOR = 1.05;           // sinuosidade residual sobre o traçado gerado
export const LOCAL_ROAD = 'acesso local';

// ---------------------------------------------------------------------------
// Geometria
// ---------------------------------------------------------------------------
const rad = (d: number) => (d * Math.PI) / 180;
export function haversineKm(a: LatLon, b: LatLon): number {
  const dLat = rad(b[0] - a[0]), dLon = rad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}
/** Rumo em graus (0 = norte, 90 = leste). */
export function bearing(a: LatLon, b: LatLon): number {
  const kx = 111.32 * Math.cos(rad((a[0] + b[0]) / 2));
  return (Math.atan2((b[1] - a[1]) * kx, (b[0] - a[0]) * 110.57) * 180) / Math.PI;
}
function turn(b1: number, b2: number): 'direita' | 'esquerda' | 'frente' {
  let d = b2 - b1;
  while (d > 180) d -= 360;
  while (d < -180) d += 360;
  return d > 28 ? 'direita' : d < -28 ? 'esquerda' : 'frente';
}
export function offsetKm(p: LatLon, eastKm: number, northKm: number): LatLon {
  return [p[0] + northKm / 110.57, p[1] + eastKm / (111.32 * Math.cos(rad(p[0])))];
}
export function hash32(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
export function rng(seed: number) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** Traçado esquemático com curvas suaves e determinísticas entre dois pontos. */
function shape(a: LatLon, b: LatLon, seed: number, maxAmpKm = 5): LatLon[] {
  const d = haversineKm(a, b);
  const n = Math.max(2, Math.ceil(d / 10));
  const r = rng(seed);
  const amp = Math.min(maxAmpKm, d * 0.03), k1 = 1 + Math.floor(r() * 3), k2 = 3 + Math.floor(r() * 4);
  const p1 = r() * 6.283, p2 = r() * 6.283, mix = 0.2 + r() * 0.3;
  const kx = 111.32 * Math.cos(rad((a[0] + b[0]) / 2)), ky = 110.57;
  const dx = (b[1] - a[1]) * kx, dy = (b[0] - a[0]) * ky, len = Math.hypot(dx, dy) || 1;
  const px = -dy / len, py = dx / len;
  const pts: LatLon[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, env = Math.sin(Math.PI * t);
    const off = amp * env * ((1 - mix) * Math.sin(k1 * Math.PI * t + p1) + mix * Math.sin(k2 * Math.PI * t + p2));
    pts.push([a[0] + (b[0] - a[0]) * t + (py * off) / ky, a[1] + (b[1] - a[1]) * t + (px * off) / kx]);
  }
  pts[0] = a; pts[n] = b;
  return pts;
}
function cumulative(pts: LatLon[]): number[] {
  const c = [0];
  for (let i = 1; i < pts.length; i++) c.push(c[i - 1] + haversineKm(pts[i - 1], pts[i]) * ROAD_FACTOR);
  return c;
}

// ---------------------------------------------------------------------------
// Rede
// ---------------------------------------------------------------------------
export interface REdge { id: string; a: string; b: string; road: string; pts: LatLon[]; cum: number[]; km: number }
export const NODE_BY_ID = new Map(NODES.map((n) => [n.id, n]));
export const EDGES: REdge[] = ROADS.map(([a, b, road]) => {
  const na = NODE_BY_ID.get(a), nb = NODE_BY_ID.get(b);
  if (!na || !nb) throw new Error(`malha: nó inexistente ${a} / ${b}`);
  const pts = shape([na.lat, na.lon], [nb.lat, nb.lon], hash32(`${a}|${b}`));
  const cum = cumulative(pts);
  return { id: `${a}|${b}`, a, b, road, pts, cum, km: cum[cum.length - 1] };
});
const ADJ = new Map<string, { to: string; edge: REdge }[]>();
for (const e of EDGES) {
  (ADJ.get(e.a) ?? ADJ.set(e.a, []).get(e.a)!).push({ to: e.b, edge: e });
  (ADJ.get(e.b) ?? ADJ.set(e.b, []).get(e.b)!).push({ to: e.a, edge: e });
}

export function cityNode(name: string, uf: string): RNode | null {
  return NODE_BY_ID.get(`${slug(name)}-${uf.toLowerCase()}`) ?? null;
}

/** Menor caminho (Dijkstra) entre nós; devolve a sequência de nós ou null. */
export function shortestPath(from: string, to: string): string[] | null {
  if (from === to) return [from];
  const dist = new Map<string, number>([[from, 0]]), prev = new Map<string, string>(), done = new Set<string>();
  while (true) {
    let u: string | null = null, best = Infinity;
    for (const [k, d] of dist) if (!done.has(k) && d < best) { best = d; u = k; }
    if (u == null) return null;
    if (u === to) break;
    done.add(u);
    for (const { to: w, edge } of ADJ.get(u) ?? []) {
      const nd = best + edge.km;
      if (nd < (dist.get(w) ?? Infinity)) { dist.set(w, nd); prev.set(w, u); }
    }
  }
  const path = [to];
  while (path[0] !== from) path.unshift(prev.get(path[0])!);
  return path;
}
function edgeBetween(a: string, b: string): { edge: REdge; rev: boolean } {
  const e = (ADJ.get(a) ?? []).find((x) => x.to === b)!.edge;
  return { edge: e, rev: e.a !== a };
}

/** Posição determinística de uma instalação ao redor da sua cidade (4–13 km do centro). */
export function facilityPoint(key: string, city: LatLon): LatLon {
  const r = rng(hash32(`fac:${key}`));
  const ang = r() * 2 * Math.PI, dist = 4 + r() * 9;
  return offsetKm(city, dist * Math.sin(ang), dist * Math.cos(ang));
}

/** Distância rodoviária entre duas cidades da malha (km) ou null se alguma não estiver nela. */
export function roadKmBetweenCities(a: { name: string; uf: string }, b: { name: string; uf: string }): number | null {
  const na = cityNode(a.name, a.uf), nb = cityNode(b.name, b.uf);
  if (!na || !nb) return null;
  const p = shortestPath(na.id, nb.id);
  if (!p) return null;
  let km = 0;
  for (let i = 1; i < p.length; i++) km += edgeBetween(p[i - 1], p[i]).edge.km;
  return km;
}

// ---------------------------------------------------------------------------
// Rotas, manobras e pontos de interesse
// ---------------------------------------------------------------------------
export interface Place { key: string; name: string; city: string; uf: string }
export type Dir = 'direita' | 'esquerda' | 'frente';
export interface Step { km: number; kind: 'partida' | 'manobra' | 'passagem' | 'chegada'; dir: Dir | null; road: string; toward: string; at: string; text: string }
export interface RouteRoad { from: number; to: number; road: string }
export interface Route {
  origin: string; destination: string; pts: LatLon[]; cum: number[]; km: number;
  steps: Step[]; roads: RouteRoad[]; nodes: { id: string; name: string; uf: string; km: number }[];
  edges: { id: string; from: number; to: number; rev: boolean }[]; ufs: string[]; approximate: true;
}

const DIR_TXT: Record<Dir, string> = { direita: 'vire à direita', esquerda: 'vire à esquerda', frente: 'siga em frente' };

export function buildRoute(o: Place, d: Place): Route | null {
  const oc = cityNode(o.city, o.uf), dc = cityNode(d.city, d.uf);
  if (!oc || !dc) return null;
  const path = shortestPath(oc.id, dc.id);
  if (!path) return null;
  const oCity: LatLon = [oc.lat, oc.lon], dCity: LatLon = [dc.lat, dc.lon];
  const oPt = facilityPoint(o.key, oCity), dPt = facilityPoint(d.key, dCity);
  const pts: LatLon[] = [];
  const roads: RouteRoad[] = [];
  const nodes: Route['nodes'] = [];
  const edges: Route['edges'] = [];
  const push = (seg: LatLon[]) => { for (let i = pts.length ? 1 : 0; i < seg.length; i++) pts.push(seg[i]); };
  const kmNow = () => cumulative(pts).at(-1) ?? 0;

  push(shape(oPt, oCity, hash32(`spur:${o.key}`), 0.8));
  let k0 = kmNow();
  roads.push({ from: 0, to: k0, road: LOCAL_ROAD });
  nodes.push({ id: oc.id, name: oc.name, uf: oc.uf, km: k0 });
  for (let i = 1; i < path.length; i++) {
    const { edge, rev } = edgeBetween(path[i - 1], path[i]);
    push(rev ? [...edge.pts].reverse() : edge.pts);
    const k1 = kmNow();
    edges.push({ id: edge.id, from: k0, to: k1, rev });
    const last = roads.at(-1)!;
    if (last.road === edge.road) last.to = k1; else roads.push({ from: k0, to: k1, road: edge.road });
    const n = NODE_BY_ID.get(path[i])!;
    nodes.push({ id: n.id, name: n.name, uf: n.uf, km: k1 });
    k0 = k1;
  }
  push(shape(dCity, dPt, hash32(`spur:${d.key}`), 0.8));
  const cum = cumulative(pts);
  const total = cum.at(-1)!;
  roads.push({ from: k0, to: total, road: LOCAL_ROAD });

  // Manobras: rumo de chegada/saída em cada nó (nó a nó, mais estável que o traçado curvo)
  const geo = (id: string): LatLon => { const n = NODE_BY_ID.get(id)!; return [n.lat, n.lon]; };
  const seq: LatLon[] = [oPt, ...path.map(geo), dPt];
  const roadAfter = (i: number) => (i === 0 ? LOCAL_ROAD : i <= path.length - 1 ? edgeBetween(path[i - 1], path[i]).edge.road : LOCAL_ROAD);
  // rodovia usada ao SAIR do nó path[i]
  const outRoad = (i: number) => (i < path.length - 1 ? edgeBetween(path[i], path[i + 1]).edge.road : LOCAL_ROAD);
  const towardFrom = (i: number) => {
    const r = outRoad(i);
    if (r === LOCAL_ROAD) return d.name;
    let j = i + 1;
    while (j < path.length - 1 && outRoad(j) === r) j++;
    return NODE_BY_ID.get(path[j])!.name;
  };
  const steps: Step[] = [{ km: 0, kind: 'partida', dir: null, road: LOCAL_ROAD, toward: oc.name, at: o.name,
    text: `Saia de ${o.name} e siga pelo acesso local até ${oc.name}` }];
  for (let i = 0; i < path.length; i++) {
    const n = NODE_BY_ID.get(path[i])!;
    const km = nodes[i].km;
    const inRoad = roadAfter(i), out = outRoad(i);
    const dir = turn(bearing(seq[i], seq[i + 1]), bearing(seq[i + 1], seq[i + 2]));
    const toward = towardFrom(i);
    if (i === path.length - 1) {
      steps.push({ km, kind: 'manobra', dir, road: LOCAL_ROAD, toward: d.name, at: n.name,
        text: `Em ${n.name}, ${dir === 'frente' ? 'siga em frente' : DIR_TXT[dir]} e pegue o acesso local até ${d.name}` });
    } else if (i === 0 || inRoad !== out) {
      steps.push({ km, kind: 'manobra', dir, road: out, toward, at: n.name,
        text: `Em ${n.name}, ${dir === 'frente' ? 'continue em frente' : DIR_TXT[dir]} na ${out} sentido ${toward}` });
    } else {
      steps.push({ km, kind: 'passagem', dir: null, road: out, toward, at: n.name, text: `Passando por ${n.name} (${n.uf}) pela ${out}` });
    }
  }
  steps.push({ km: total, kind: 'chegada', dir: null, road: LOCAL_ROAD, toward: d.name, at: d.name, text: `Você chegou: ${d.name}` });
  const ufs = [...new Set(nodes.map((n) => n.uf))];
  return { origin: o.name, destination: d.name, pts, cum, km: total, steps, roads, nodes, edges, ufs, approximate: true };
}

export function pointAt(route: { pts: LatLon[]; cum: number[] }, km: number): { p: LatLon; heading: number } {
  const { pts, cum } = route;
  const k = Math.max(0, Math.min(km, cum[cum.length - 1]));
  let lo = 0, hi = cum.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= k) lo = m; else hi = m; }
  const seg = cum[hi] - cum[lo] || 1, t = (k - cum[lo]) / seg;
  const a = pts[lo], b = pts[hi];
  return { p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], heading: bearing(a, b) };
}
export function roadAt(route: Route, km: number): string {
  return route.roads.find((r) => km >= r.from && km <= r.to)?.road ?? LOCAL_ROAD;
}
export function nextStep(route: Route, km: number, kinds: Step['kind'][] = ['manobra', 'chegada']): Step | null {
  return route.steps.find((s) => s.km > km + 0.05 && kinds.includes(s.kind)) ?? null;
}

// Pontos de interesse fictícios (gerados de forma determinística ao longo de cada ligação)
export type PoiType = 'posto' | 'oficina' | 'descanso';
export interface Poi {
  id: string; type: PoiType; name: string; edge: string; f: number; side: 'direita' | 'esquerda'; spur_km: number;
  lat: number; lon: number; services: string[]; price_factor: number; road: string; near: string;
}
const POI_NAMES: Record<PoiType, string[]> = {
  posto: ['Posto Rota do Grão', 'Posto Cerrado Vivo', 'Auto Posto Divisa', 'Posto Ipê Amarelo', 'Posto Boa Viagem', 'Posto Sol do Campo',
    'Posto Estrela da Estrada', 'Posto Chapadão', 'Posto Trevo Novo', 'Posto Caminho das Águas', 'Posto Graneleiro', 'Posto Serra Azul'],
  oficina: ['Oficina Diesel Forte', 'Mecânica Estradeiro', 'Centro Automotivo Rodotrem', 'Oficina Pé na Estrada', 'Diesel Center Cerrado', 'Mecânica Eixo Firme'],
  descanso: ['Ponto de Parada e Descanso', 'Área de Descanso Caminhoneiro Amigo', 'Parada Segura', 'Pátio de Descanso Estradeiro'],
};
const POI_SERVICES: Record<PoiType, string[]> = {
  posto: ['diesel S10', 'Arla 32', 'conveniência', 'banho'], oficina: ['mecânica diesel', 'borracharia', 'elétrica'],
  descanso: ['estacionamento vigiado', 'banho', 'refeição'],
};
function edgePoint(e: REdge, f: number): { p: LatLon; h: number } {
  const { p, heading } = pointAt(e, f * e.km);
  return { p, h: heading };
}
export const POIS: Poi[] = (() => {
  const out: Poi[] = [];
  for (const e of EDGES) {
    const r = rng(hash32(`poi:${e.id}`));
    const plan: [PoiType, number][] = [['posto', 140], ['oficina', 260], ['descanso', 320]];
    for (const [type, every] of plan) {
      const n = Math.floor(e.km / every) + (e.km > every * 0.45 ? 1 : 0);
      for (let i = 0; i < n; i++) {
        const f = Math.min(0.95, Math.max(0.05, (i + 0.5) / n + (r() - 0.5) * (0.6 / n)));
        const side = r() < 0.5 ? 'direita' : 'esquerda';
        const spur = 0.5 + r() * 1.8;
        const { p, h } = edgePoint(e, f);
        const perp = ((h + (side === 'direita' ? 90 : -90)) * Math.PI) / 180;
        const pp = offsetKm(p, spur * Math.sin(perp), spur * Math.cos(perp));
        const na = NODE_BY_ID.get(e.a)!, nb = NODE_BY_ID.get(e.b)!;
        const names = POI_NAMES[type];
        out.push({ id: `${type}:${e.id}:${i}`, type, name: names[Math.floor(r() * names.length)], edge: e.id, f, side, spur_km: Math.round(spur * 10) / 10,
          lat: pp[0], lon: pp[1], services: POI_SERVICES[type], price_factor: Math.round((0.96 + r() * 0.1) * 1000) / 1000, road: e.road,
          near: f < 0.5 ? na.name : nb.name });
      }
    }
  }
  return out;
})();
export const POI_BY_ID = new Map(POIS.map((p) => [p.id, p]));

export interface RoutePoi extends Poi { km: number; route_side: 'direita' | 'esquerda'; attach: LatLon }
export function routePois(route: Route): RoutePoi[] {
  const out: RoutePoi[] = [];
  for (const re of route.edges) {
    for (const p of POIS) {
      if (p.edge !== re.id) continue;
      const frac = re.rev ? 1 - p.f : p.f;
      const km = re.from + frac * (re.to - re.from);
      const side = re.rev ? (p.side === 'direita' ? 'esquerda' : 'direita') : p.side;
      out.push({ ...p, km, route_side: side, attach: pointAt(route, km).p });
    }
  }
  return out.sort((a, b) => a.km - b.km);
}

/** Projeção local em km (x = leste, y = sul) para desenhar o mapa. */
export function project(p: LatLon, lat0 = -15): [number, number] {
  return [p[1] * 111.32 * Math.cos(rad(lat0)), -p[0] * 110.57];
}

export function fmtKm(km: number): string {
  if (km < 1) return `${Math.max(50, Math.round((km * 1000) / 50) * 50)} metros`;
  if (km < 10) return `${(Math.round(km * 10) / 10).toLocaleString('pt-BR')} quilômetros`;
  return `${Math.round(km)} quilômetros`;
}
