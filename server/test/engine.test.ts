import { describe, expect, test } from 'bun:test';
import { estimatedRoadKm, haversineKm, polygonAreaHa, validatePolygon } from '../src/engine/geo';
import { demandFactor, driverProfitEstimate, quoteFreight, type FreightCostParams } from '../src/engine/freight-pricing';
import { cropKc, dailyGdd, et0Hargreaves, expectedYield, inPlantingWindow, soilWaterStep, stageFor, waterStress } from '../src/engine/agro';
import { boustrophedonPosition, checkOperation, fieldCapacityHaH, resaleValueCents, wearAfterHours, type MachineModel, type OperationType } from '../src/engine/operations';
import { nextPrice, realToOncIndex } from '../src/engine/economy';
import { deteriorationRisk, dryingShrink, occupancyColor } from '../src/engine/silo';
import { checkSamples, detectRefuel, evaluateDelivery, matchJob, overspeed } from '../src/engine/telemetry';
import { simulateDay } from '../src/engine/weather-sim';

const params: FreightCostParams = {
  diesel_onc_l: 6.2, consumo_km_l: { carreta_ls_6e: 2.4 }, pedagio_onc_por_eixo_100km: 9.5, pneus_onc_por_eixo_km: 0.035,
  manutencao_onc_km: 0.45, depreciacao_onc_km: 0.55, seguro_pct_valor_carga: 0.12, mao_de_obra_onc_hora: 28,
  velocidade_media_kmh: 60, horas_carga_descarga: 4, fator_retorno_vazio: 0.6, margem_pct: 18,
};

describe('geografia', () => {
  test('Sorriso–Rondonópolis ~ 450 km em linha reta', () => {
    const d = haversineKm(-12.5425, -55.7211, -16.4673, -54.6372);
    expect(d).toBeGreaterThan(430);
    expect(d).toBeLessThan(470);
    expect(estimatedRoadKm(-12.5425, -55.7211, -16.4673, -54.6372)).toBe(Math.round(d * 1.25));
  });
  test('mesma cidade tem distância mínima', () => {
    expect(estimatedRoadKm(-12.5, -55.7, -12.5, -55.7)).toBe(15);
  });
  test('área de um retângulo 1000 × 500 m = 50 ha', () => {
    expect(polygonAreaHa([[0, 0], [1000, 0], [1000, 500], [0, 500]])).toBe(50);
  });
  test('polígono que se cruza é rejeitado', () => {
    expect(validatePolygon([[0, 0], [1000, 1000], [1000, 0], [0, 1000]])).toContain('cruza');
    expect(validatePolygon([[0, 0], [1000, 0], [1000, 500], [0, 500]])).toBeNull();
  });
});

describe('precificação de fretes', () => {
  const base = { distanceKm: 450, tonsPerTrip: 32, cargoValuePerTon: 2200, configCode: 'carreta_ls_6e', axles: 6, month: 5 };
  test('decompõe custos e aplica margem', () => {
    const q = quoteFreight(base, params);
    const soma = Object.values(q.componentes).reduce((a, b) => a + b, 0);
    expect(Math.abs(soma - q.despesasViagem)).toBeLessThan(0.05);
    expect(q.receitaBrutaViagem).toBeCloseTo(q.despesasViagem * 1.18, 0);
    expect(q.lucroViagem).toBeCloseTo(q.receitaBrutaViagem - q.despesasViagem, 1);
    expect(q.valorTonelada).toBeCloseTo(q.receitaBrutaViagem / 32, 1);
    expect(q.margemPct).toBeGreaterThan(15);
  });
  test('carga de retorno barateia o frete', () => {
    expect(quoteFreight({ ...base, backhaul: true }, params).valorTonelada)
      .toBeLessThan(quoteFreight(base, params).valorTonelada);
  });
  test('sazonalidade de safra e falta de motoristas encarecem', () => {
    const normal = quoteFreight(base, params).valorTonelada;
    const safra = quoteFreight({ ...base, month: 3, seasonality: { '3': 1.2 }, demandFactor: 1.3 }, params).valorTonelada;
    expect(safra).toBeCloseTo(normal * 1.2 * 1.3, 0);
  });
  test('piso ANTT só se aplica quando maior que o calculado', () => {
    const q = quoteFreight({ ...base, antt: { active: true, ccd: 50, cc: 1000, onc_per_real: 1 } }, params);
    expect(q.pisoAntt.aplicado).toBe(true);
    expect(q.receitaBrutaViagem).toBe(50 * 450 + 1000);
    const semCoef = quoteFreight({ ...base, antt: { active: true, ccd: 0, cc: 0, onc_per_real: 1 } }, params);
    expect(semCoef.pisoAntt.aviso).toBeDefined();
  });
  test('rentabilidade do motorista e índice de demanda', () => {
    const r = driverProfitEstimate(params, 120, 450, 'carreta_ls_6e', 6, 32, 2200);
    expect(r.receita).toBe(3840);
    expect(r.lucro).toBeCloseTo(r.receita - r.custos, 2);
    expect(demandFactor(0, 10)).toBeCloseTo(0.9);
    expect(demandFactor(100_000, 1)).toBe(1.4);
  });
});

describe('modelo agronômico', () => {
  test('graus-dia com corte', () => {
    expect(dailyGdd(18, 30, 10, 30, 40)).toBe(14);
    expect(dailyGdd(5, 9, 10, 30, 40)).toBe(0);
    expect(dailyGdd(30, 40, 10, 30, 40)).toBeCloseTo(10, 5); // 35 °C: metade da faixa
  });
  test('ET0 plausível no Cerrado', () => {
    const et = et0Hargreaves(19, 32, -12.5, 300);
    expect(et).toBeGreaterThan(3.5);
    expect(et).toBeLessThan(7);
  });
  test('balanço hídrico e estresse', () => {
    expect(soilWaterStep(50, 0, 5, 'argiloso')).toBeLessThan(50);
    expect(soilWaterStep(50, 60, 5, 'arenoso')).toBe(100);
    expect(waterStress(80, 0.4)).toBe(0);
    expect(waterStress(10, 0.8)).toBeLessThan(waterStress(10, 0.2));
    expect(cropKc(0.6)).toBe(1.1);
  });
  test('estádios', () => {
    expect(stageFor(2).fieldState).toBe('semeado');
    expect(stageFor(8).fieldState).toBe('germinando');
    expect(stageFor(60).stage).toBe('florescimento');
    expect(stageFor(100).fieldState).toBe('maduro');
  });
  test('produtividade cai com estresse e daninhas', () => {
    const ideal = expectedYield(3.6, { fertility: 80, ph: 6, compaction: 20, weeds: 0, pests: 0, diseases: 0, avgWaterStress: 0,
      nutrientFactor: 1, seedFactor: 1, inWindow: true, droughtTolerance: 0.4 });
    const ruim = expectedYield(3.6, { fertility: 40, ph: 4.8, compaction: 70, weeds: 60, pests: 30, diseases: 30, avgWaterStress: 0.5,
      nutrientFactor: 0.8, seedFactor: 0.95, inWindow: false, droughtTolerance: 0.4 });
    expect(ideal.tHa).toBe(3.6);
    expect(ruim.tHa).toBeLessThan(1.5);
  });
  test('janela de plantio, inclusive virando o ano', () => {
    const w = [{ uf: 'MT', inicio: '09-16', fim: '12-31' }, { uf: 'MA', inicio: '11-01', fim: '01-31' }];
    expect(inPlantingWindow(w, 'MT', new Date('2026-10-15T15:00:00Z')).ok).toBe(true);
    expect(inPlantingWindow(w, 'MT', new Date('2026-07-15T15:00:00Z')).ok).toBe(false);
    expect(inPlantingWindow(w, 'MA', new Date('2027-01-10T15:00:00Z')).ok).toBe(true);
    expect(inPlantingWindow(w, 'SP', new Date('2026-10-15T15:00:00Z')).ok).toBe(false);
  });
  test('clima simulado é determinístico e respeita a seca do Cerrado', () => {
    const a = simulateDay(-12.5, -55.7, new Date('2026-07-10T12:00:00Z'));
    const b = simulateDay(-12.5, -55.7, new Date('2026-07-10T12:00:00Z'));
    expect(a).toEqual(b);
    expect(a.rain_prob).toBeLessThan(10);
    const chuva = simulateDay(-12.5, -55.7, new Date('2026-07-10T12:00:00Z'), [{ type: 'chuva_intensa', intensity: 1 }]);
    expect(chuva.rain_mm).toBeGreaterThanOrEqual(95);
  });
});

describe('operações agrícolas', () => {
  const trator = (hp: number): MachineModel => ({ id: 't', category: 'trator', brand: 'X', model: `T${hp}`, self_propelled: false, power_hp: hp,
    required_power_hp: null, work_width_m: null, work_speed_kmh: null, field_efficiency: 0.75, fuel_lph: hp / 11, operations: [] });
  const plantadeira: MachineModel = { id: 'p', category: 'plantadeira', brand: 'X', model: 'PL-24', self_propelled: false, power_hp: null,
    required_power_hp: 220, work_width_m: 12, work_speed_kmh: 7, field_efficiency: 0.68, fuel_lph: 0, operations: ['semeadura', 'plantio_direto'] };
  const pulverizador: MachineModel = { id: 'a', category: 'pulverizador_autopropelido', brand: 'X', model: 'AP', self_propelled: true,
    power_hp: 230, required_power_hp: null, work_width_m: 36, work_speed_kmh: 18, field_efficiency: 0.62, fuel_lph: 22,
    operations: ['herbicida', 'fungicida'] };
  const semeadura: OperationType = { code: 'semeadura', name: 'Semeadura', needs_machine: true, implement_categories: ['plantadeira'],
    power_categories: ['trator'], from_states: ['preparado'], to_state: 'semeado', requires_planting: false, max_rain_mm_h: 1,
    max_wind_kmh: null, effects: { carga_motor: 0.75 }, uses_crop_seed: true };
  const fungicida: OperationType = { ...semeadura, code: 'fungicida', name: 'Fungicida', implement_categories: ['pulverizador_arrasto'],
    power_categories: ['trator', 'pulverizador_autopropelido'], from_states: ['desenvolvimento'], requires_planting: true };

  test('capacidade de campo', () => {
    expect(fieldCapacityHaH(12, 7, 0.68)).toBeCloseTo(5.712, 3);
  });
  test('potência insuficiente é bloqueada', () => {
    const r = checkOperation(semeadura, 'preparado', false, trator(180), plantadeira);
    expect(r.ok).toBe(false);
    expect(r.errors.join()).toContain('Potência insuficiente');
  });
  test('trator adequado + plantadeira', () => {
    const r = checkOperation(semeadura, 'preparado', false, trator(260), plantadeira);
    expect(r.ok).toBe(true);
    expect(r.rateHaH).toBeCloseTo(5.712, 2);
    expect(r.fuelLph).toBeGreaterThan(10);
  });
  test('estado do talhão e cultura exigida', () => {
    expect(checkOperation(semeadura, 'maduro', false, trator(260), plantadeira).ok).toBe(false);
    expect(checkOperation(fungicida, 'desenvolvimento', false, pulverizador, null).ok).toBe(false);
    expect(checkOperation(fungicida, 'desenvolvimento', true, pulverizador, null).ok).toBe(true);
  });
  test('máquina maior rende mais', () => {
    const p36 = { ...plantadeira, required_power_hp: 300, work_width_m: 18, work_speed_kmh: 7.5, field_efficiency: 0.7 };
    expect(checkOperation(semeadura, 'preparado', false, trator(400), p36).rateHaH)
      .toBeGreaterThan(checkOperation(semeadura, 'preparado', false, trator(400), plantadeira).rateHaH);
  });
  test('desgaste, revenda e animação em faixas', () => {
    expect(wearAfterHours(100, 1000, 10000)).toBe(84);
    expect(resaleValueCents(100_000_00, 0, 10000, 100)).toBe(85_000_00);
    const pos = boustrophedonPosition({ minX: 0, minY: 0, maxX: 100, maxY: 50 }, 10, 0.15);
    expect(pos.passes).toBe(10);
    expect(pos.pass).toBe(1);
    expect(pos.heading).toBe(270);
  });
});

describe('economia e silos', () => {
  test('falta eleva o preço dentro do limite diário', () => {
    const r = nextPrice({ current: 1.1, ref: 1.1, floorPct: 50, ceilingPct: 200, supply: 100, demand: 900, sensitivity: 0.5, maxDailyPct: 3, days: 1 });
    expect(r.price).toBeGreaterThan(1.1);
    expect(r.pctChange).toBeLessThanOrEqual(3.0001);
  });
  test('excesso reduz e o piso segura', () => {
    const r = nextPrice({ current: 0.56, ref: 1.1, floorPct: 50, ceilingPct: 200, supply: 1e9, demand: 0, sensitivity: 1, maxDailyPct: 3, days: 10 });
    expect(r.price).toBe(0.55);
  });
  test('influência do mercado real', () => {
    const r = nextPrice({ current: 2, ref: 2, floorPct: 50, ceilingPct: 200, supply: 1, demand: 1, sensitivity: 0.5, maxDailyPct: 3, days: 1, realRef: 2.5, realWeight: 0.3 });
    expect(r.price).toBeCloseTo(2.06, 2); // limitado a +3%
    expect(realToOncIndex(120, 'R$/sc 60 kg', 1)).toBe(2);
    expect(realToOncIndex(10, 'US$/bu', 1)).toBeNull();
  });
  test('cores de ocupação e quebra de secagem', () => {
    expect(occupancyColor(50)).toBe('verde');
    expect(occupancyColor(72)).toBe('amarelo');
    expect(occupancyColor(90)).toBe('laranja');
    expect(occupancyColor(96)).toBe('vermelho');
    expect(occupancyColor(10, undefined, true)).toBe('vermelho');
    expect(dryingShrink(50000, 18, 14, 0.3)).toBeCloseTo(2475.58, 1);
    expect(deteriorationRisk(14, 14, 35)).toBe(0);
    expect(deteriorationRisk(20, 14, 33)).toBe(1);
  });
});

describe('telemetria', () => {
  test('detecta odômetro regredindo, distância e salto impossíveis', () => {
    const a = { t: 0, odometer_km: 100, x: 0, z: 0 };
    expect(checkSamples(a, { t: 60_000, odometer_km: 101.5, x: 1500, z: 0 }, 150).flags).toEqual([]);
    expect(checkSamples(a, { t: 60_000, odometer_km: 99, x: 0, z: 0 }, 150).flags).toContain('odometro_regrediu');
    expect(checkSamples(a, { t: 60_000, odometer_km: 140, x: 0, z: 0 }, 150).flags).toContain('distancia_impossivel');
    expect(checkSamples(a, { t: 10_000, odometer_km: 100.2, x: 90_000, z: 0 }, 150).flags).toContain('salto_de_posicao');
    expect(checkSamples(a, { t: 10_000, odometer_km: 100.2, x: 90_000, z: 0 }, 150, true).flags).toEqual([]);
    expect(checkSamples(a, { t: 0, odometer_km: 100, x: 0, z: 0 }, 150).flags).toEqual([]);            // mesmo milissegundo
    expect(checkSamples({ ...a, t: 10_000 }, { t: 0, odometer_km: 100 }, 150).flags).toContain('relogio_invalido');
  });
  test('excesso de velocidade com tolerância', () => {
    expect(overspeed(95, 80, 10)).toBe(true);
    expect(overspeed(89, 80, 10)).toBe(false);
    expect(overspeed(120, 0, 10)).toBe(false);
  });
  test('correspondência do trabalho do jogo com o frete', () => {
    const load = { origin_facility_id: 'O', destination_facility_id: 'D', product_id: 'P', quantity_kg: 30000 };
    const maps = [{ game_company_id: 'agro_sup', game_city_id: null, facility_id: 'O' }, { game_company_id: 'coop_x', game_city_id: 'sorriso', facility_id: 'D' }];
    const cargos = [{ game_cargo_id: 'fertilizer', product_id: 'P' }];
    const job = { source_company_id: 'agro_sup', destination_company_id: 'coop_x', destination_city_id: 'sorriso', cargo_id: 'fertilizer', cargo_mass_kg: 29000 };
    expect(matchJob(job, load, maps, cargos, 'estrito')).toMatchObject({ accepted: true, level: 'verificada' });
    expect(matchJob({ ...job, destination_company_id: 'outra' }, load, maps, cargos, 'estrito').accepted).toBe(false);
    expect(matchJob({ ...job, destination_company_id: 'outra' }, load, maps, cargos, 'flexivel').accepted).toBe(false);
    expect(matchJob({ ...job, source_company_id: 'outra' }, load, maps, cargos, 'flexivel')).toMatchObject({ accepted: true, level: 'com_alertas' });
    expect(matchJob({}, load, [], [], 'livre')).toMatchObject({ accepted: true, level: 'declarada' });
    expect(matchJob({}, load, [], [], 'flexivel').accepted).toBe(true); // sem mapeamento: aceita com alertas
  });
  test('avaliação da entrega', () => {
    const trip = { drivenKm: 450, flags: [], startedAt: 0, overspeedEvents: 0, maxSpeedKmh: 88, fuelUsedL: 180, ferryOrTrain: false };
    expect(evaluateDelivery(trip, 460, 0.031, 'verificada', 0.5, 3_600_000)).toMatchObject({ status: 'verificada', damagePct: 3.1 });
    expect(evaluateDelivery({ ...trip, drivenKm: 50 }, 460, 0, 'verificada', 0.5, 3_600_000).flags).toContain('distancia_percorrida_insuficiente');
    expect(evaluateDelivery({ ...trip, flags: ['odometro_regrediu'] }, 460, 0, 'verificada', 0, 3_600_000).status).toBe('rejeitada');
    expect(detectRefuel(100, 400, 0)).toBe(300);
    expect(detectRefuel(100, 400, 60)).toBe(0);
  });
});
