// Módulos compartilhados entre servidor e app: malha/GPS, viagem, documentos, hash e copiloto.
import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { copilotAnswer } from '../../shared/copilot';
import { buildNfe, DISCLAIMER, fakeReg, virtualKey, WATERMARK, type LoadDocCtx } from '../../shared/documents';
import { buildRoute, NODES, POIS, roadKmBetweenCities, routePois, shortestPath } from '../../shared/roads';
import { sha256Hex } from '../../shared/sha256';
import { arriveStop, leaveStop, newTrip, planDetour, refuel, tripPos } from '../../shared/trip';

const route = buildRoute({ key: 'silo', name: 'Silo 1', city: 'Lucas do Rio Verde', uf: 'MT' }, { key: 'term', name: 'Terminal', city: 'Rondonópolis', uf: 'MT' })!;
const pois = routePois(route);
const pm = new Map(pois.map((p) => [p.id, p]));

describe('malha rodoviária e rotas', () => {
  test('todas as cidades do jogo estão conectadas e as distâncias são plausíveis', () => {
    const cities = NODES.slice(0, 23);
    for (const c of cities) expect(shortestPath(cities[0].id, c.id)).not.toBeNull();
    const km = roadKmBetweenCities({ name: 'Sorriso', uf: 'MT' }, { name: 'Santos', uf: 'SP' })!;
    expect(km).toBeGreaterThan(1700);
    expect(km).toBeLessThan(2300);
  });
  test('rota tem manobras com rodovia e sentido, chegada no fim e postos fictícios no caminho', () => {
    expect(route.km).toBeGreaterThan(450);
    expect(route.km).toBeLessThan(600);
    expect(route.steps[0].kind).toBe('partida');
    expect(route.steps.at(-1)!.kind).toBe('chegada');
    expect(route.steps.some((s) => s.kind === 'manobra' && /BR-163/.test(s.road) && s.toward)).toBe(true);
    expect(pois.some((p) => p.type === 'posto')).toBe(true);
    expect(POIS.every((p) => !/Shell|Ipiranga|Petrobras|Ale /i.test(p.name))).toBe(true);
    expect(POIS.every((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon))).toBe(true);
    for (const p of pois) expect(Math.abs(p.lat - p.attach[0]) + Math.abs(p.lon - p.attach[1])).toBeLessThan(0.05);
    expect(route.ufs).toEqual(['MT']);
  });
});

describe('viagem virtual do GPS', () => {
  test('desvio ao posto: para no posto, abastece, volta à rota e chega ao destino', () => {
    let t = newTrip(route, { mode: 'virtual', now: 0, fuel_l: 200, fuel_cap: 700, km_per_l: 2.3, sec_per_km: 2 });
    expect(tripPos(t, route, pm, 20_000).main_km).toBeCloseTo(10, 5);
    const posto = pois.find((p) => p.type === 'posto' && p.km > 30)!;
    t = planDetour(t, route, pm, 20_000, posto.id);
    const atPoi = 20_000 + (posto.km - 10 + posto.spur_km) * 2000 + 1000;
    const p1 = tripPos(t, route, pm, atPoi);
    expect(p1.at_stop).toBe('poi');
    expect(p1.on_detour).toBe(true);
    expect(Number.isFinite(p1.p[0]) && Number.isFinite(p1.p[1])).toBe(true);
    t = arriveStop(t, route, pm, atPoi);
    t = refuel(t, 500);
    expect(t.fuel_since).toBeLessThanOrEqual(700);
    t = leaveStop(t, atPoi);
    expect(t.legs[0].k).toBe('volta');
    const back = tripPos(t, route, pm, atPoi + (posto.spur_km + 5) * 2000);
    expect(back.on_detour).toBe(false);
    expect(back.main_km).toBeCloseTo(posto.km + 5, 0);
    const end = tripPos(t, route, pm, 1e12);
    expect(end.at_stop).toBe('destino');
    expect(end.remaining_km).toBeCloseTo(0, 5);
  });
  test('pane seca: o caminhão para quando o diesel acaba', () => {
    const t = newTrip(route, { mode: 'virtual', now: 0, fuel_l: 20, fuel_cap: 700, km_per_l: 2.5, sec_per_km: 1 });
    const p = tripPos(t, route, pm, 1e9);
    expect(p.at_stop).toBe('combustivel');
    expect(p.d).toBeCloseTo(50, 5);
  });
  test('modo telemetria acompanha os km do jogo proporcionalmente', () => {
    const t = newTrip(route, { mode: 'telemetria', now: 0, fuel_l: 500, fuel_cap: 700, km_per_l: 2.3, sec_per_km: 2, planned_game_km: 100 });
    expect(tripPos(t, route, pm, 0, 50).main_km).toBeCloseTo(route.km / 2, 0);
  });
});

describe('documentos virtuais', () => {
  test('SHA-256 em JS igual ao node:crypto', () => {
    for (const s of ['', 'abc', 'ONOOBI ✓ ação', 'x'.repeat(1000)]) expect(sha256Hex(s)).toBe(createHash('sha256').update(s).digest('hex'));
  });
  test('identificadores fictícios não têm formato de CNPJ/CPF e a chave contém letras', () => {
    expect(fakeReg('a', 'PJ')).not.toMatch(/^\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}$/);
    expect(fakeReg('a', 'PF')).toMatch(/^ONB-PF/);
    const k = virtualKey('55', 'MT', '2026-12-01T00:00:00Z', 'x', 1, 7).replace(/\s/g, '');
    expect(k).toHaveLength(44);
    expect(k).toMatch(/ONOOBI/);
  });
  test('DANFE virtual traz os campos do documento real e os avisos de simulação', () => {
    const p = { name: 'Empresa X', reg: 'ONB-PJ 1', ie: 'V-1', addr: 'Silo', city: 'Sorriso', uf: 'MT' };
    const ctx: LoadDocCtx = {
      load: { id: 'l', code: 'CG-1', quantity: 49000, qty_kg: 49000 },
      order: { code: 'FR-1', distance_km: 500, deadline_sim: '2026-12-10T00:00:00Z', price_per_t_onc: 200, tolls_onc: 300, contractor: p },
      product: { code: 'soja', name: 'Soja', unit: 'kg', ncm: '1201.90.00', category: 'grao', unit_price_onc: 2.2 },
      fiscal: { cfop: '5.102', natureza: 'Venda', frete_modalidade: '0 — CIF', cfop_transporte: '5.353' },
      emitente: p, destinatario: { ...p, name: 'Y' }, transportador: null,
      motorista: { id: 'u', name: 'Maria Souza', reg: 'ONB-PF 1', cnh: 'V-1', rntrc: 'V1' },
      veiculo: { plate: 'ONO1A23', uf: 'MT', brand: 'B', model: 'M', config: 'Rodotrem', axles: 9, tare_kg: 25000, max_gross_kg: 74000, rntrc: 'V1' },
      origem: { facility: 'Silo', city: 'Sorriso', uf: 'MT', org: 'X' }, destino: { facility: 'T', city: 'Rondonópolis', uf: 'MT', org: 'Y' },
      route_ufs: ['MT'], sim_at: '2026-12-01T12:00:00Z', freight_value_onc: 9800, numbers: { nfe: 12 },
    };
    const b = buildNfe(ctx);
    const text = JSON.stringify(b);
    for (const f of ['Natureza da operação', 'NCM/SH', 'CFOP', 'Peso bruto', 'Peso líquido', 'Frete por conta', 'Placa do veículo', 'Dados adicionais', 'Canhoto'])
      expect(text).toContain(f);
    expect(b.subtitle).toBe(WATERMARK);
    expect(b.footer).toBe(DISCLAIMER);
    expect(text).toContain('não é protocolo SEFAZ');
    expect(b.sections.flatMap((s) => s.sigs ?? []).map((s) => s.key)).toEqual(['recebedor', 'motorista', 'expedicao']);
  });
});

describe('copiloto por regras', () => {
  test('sugere abastecer quando o diesel não dá para chegar', () => {
    const a = copilotAnswer('onde abastecer?', {
      load: { code: 'CG-1', product: 'Soja', qty_t: 49, origin: 'A', destination: 'B', status: 'em_transito', deadline_sim: '2026-12-10T00:00:00Z' },
      route: { km: 500, main_km: 100, remaining_km: 400, roads: ['BR-163'], ufs: ['MT'], next: null },
      trip: { mode: 'virtual', moving: true, stop_reason: null, fuel_l: 100, fuel_cap: 700, km_per_l: 2.3, eta_real_s: 800, eta_sim_h: 13 },
      pois_ahead: [{ id: 'p', type: 'posto', name: 'Posto Teste', km: 150, route_side: 'direita', near: 'X', price_factor: 1, in_km: 50 }],
    });
    expect(a).toContain('precisa abastecer');
    expect(a).toContain('Posto Teste');
  });
});
