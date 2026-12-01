// Regras de operações agrícolas: compatibilidade máquina × implemento × talhão,
// rendimento operacional (ha/h), consumo e duração.

export interface MachineModel {
  id: string; category: string; brand: string; model: string; self_propelled: boolean;
  power_hp: number | null; required_power_hp: number | null; work_width_m: number | null;
  work_speed_kmh: number | null; field_efficiency: number; fuel_lph: number; operations: string[];
}
export interface OperationType {
  code: string; name: string; needs_machine: boolean; implement_categories: string[]; power_categories: string[];
  from_states: string[]; to_state: string | null; requires_planting: boolean; max_rain_mm_h: number;
  max_wind_kmh: number | null; effects: Record<string, number | boolean>; uses_crop_seed: boolean;
}

/** Capacidade de campo efetiva (ha/h) = largura (m) × velocidade (km/h) × eficiência ÷ 10. */
export function fieldCapacityHaH(widthM: number, speedKmh: number, efficiency: number): number {
  return (widthM * speedKmh * efficiency) / 10;
}

export interface CompatResult {
  ok: boolean;
  errors: string[];
  rateHaH: number;
  fuelLph: number;
  workSource?: string;
}

export function checkOperation(op: OperationType, fieldState: string, hasPlanting: boolean,
                               power: MachineModel | null, implement: MachineModel | null,
                               powerCondition = 100): CompatResult {
  const errors: string[] = [];
  if (!op.from_states.includes(fieldState)) {
    errors.push(`"${op.name}" não pode ser feita com o talhão em "${fieldState}" (permitido: ${op.from_states.join(', ')})`);
  }
  if (op.requires_planting && !hasPlanting) errors.push(`"${op.name}" exige uma cultura implantada`);
  if (!op.needs_machine) {
    return { ok: errors.length === 0, errors, rateHaH: 40, fuelLph: 0, workSource: 'equipe' };
  }
  if (!power) {
    errors.push('Selecione a máquina motriz (trator, colheitadeira, autopropelido, drone ou pivô)');
    return { ok: false, errors, rateHaH: 0, fuelLph: 0 };
  }
  if (!op.power_categories.includes(power.category)) {
    errors.push(`${power.brand} ${power.model} (${power.category}) não executa "${op.name}"`);
  }
  if (powerCondition < 15) errors.push('Máquina danificada: faça manutenção antes de operar');

  // Qual equipamento define largura e velocidade?
  let worker: MachineModel | null = null;
  const selfDoesIt = power.self_propelled && power.operations.includes(op.code);
  const needsPlatform = power.category === 'colheitadeira';
  if (selfDoesIt && !needsPlatform) {
    worker = power;
    if (implement) errors.push(`${power.model} é autopropelido e não usa implemento nesta operação`);
  } else {
    if (!implement) {
      errors.push(`Selecione um implemento: ${op.implement_categories.join(' ou ')}`);
    } else {
      if (!op.implement_categories.includes(implement.category)) {
        errors.push(`Implemento ${implement.model} (${implement.category}) não serve para "${op.name}"`);
      } else if (!implement.operations.includes(op.code)) {
        errors.push(`Implemento ${implement.model} não executa "${op.name}"`);
      }
      if (implement.required_power_hp && power.power_hp != null && power.power_hp < implement.required_power_hp) {
        errors.push(`Potência insuficiente: ${implement.model} exige ${implement.required_power_hp} cv e o ${power.model} tem ${power.power_hp} cv`);
      }
      worker = implement;
    }
  }

  let rate = 0;
  if (worker) {
    const width = worker.work_width_m ?? 0;
    const speed = worker.work_speed_kmh ?? power.work_speed_kmh ?? 0;
    const eff = worker.field_efficiency ?? 0.7;
    rate = fieldCapacityHaH(width, speed, eff);
    if (!(rate > 0)) errors.push('Equipamento sem largura/velocidade de trabalho cadastrada');
  }
  // Máquinas gastas rendem menos (até -20%).
  rate *= 0.8 + 0.2 * Math.min(1, powerCondition / 100);

  const engineLoad = Number(op.effects.carga_motor ?? 0.7);
  let loadFactor = engineLoad;
  if (implement?.required_power_hp && power.power_hp) {
    loadFactor = engineLoad * Math.min(1, Math.max(0.45, implement.required_power_hp / power.power_hp));
  }
  const fuel = power.fuel_lph * Math.max(0.3, loadFactor) + (implement?.fuel_lph ?? 0);
  return {
    ok: errors.length === 0,
    errors,
    rateHaH: Math.round(rate * 1000) / 1000,
    fuelLph: Math.round(fuel * 100) / 100,
    workSource: worker ? `${worker.brand} ${worker.model}` : undefined,
  };
}

export function operationHours(areaHa: number, rateHaH: number): number {
  return rateHaH > 0 ? areaHa / rateHaH : Infinity;
}

/** Desgaste: perde condição proporcional às horas sobre a vida útil (fator 1,6 para chegar a ~0 no fim). */
export function wearAfterHours(conditionPct: number, hours: number, lifespanHours: number): number {
  return Math.max(0, conditionPct - (hours / lifespanHours) * 100 * 1.6);
}

/** Valor de revenda: depreciação por idade de uso (horímetro) e conservação. */
export function resaleValueCents(priceCents: number, hourMeter: number, lifespanHours: number, conditionPct: number): number {
  const usage = Math.min(1, hourMeter / lifespanHours);
  const base = priceCents * (0.85 - 0.6 * usage); // revenda imediata já perde 15%
  return Math.max(Math.round(priceCents * 0.1), Math.round(base * (0.6 + 0.4 * conditionPct / 100)));
}

/**
 * Faixas de trabalho (ida e volta) para animar a máquina sobre o talhão.
 * Devolve a posição da máquina para um progresso 0..1 dentro da caixa do polígono.
 * O cliente recorta a área trabalhada pelo próprio polígono.
 */
export function boustrophedonPosition(bbox: { minX: number; minY: number; maxX: number; maxY: number }, swathM: number,
                                      progress: number): { x: number; y: number; pass: number; passes: number; heading: number } {
  const width = bbox.maxX - bbox.minX;
  const height = bbox.maxY - bbox.minY;
  const passes = Math.max(1, Math.ceil(width / Math.max(swathM, 1)));
  const p = Math.min(0.999999, Math.max(0, progress)) * passes;
  const pass = Math.floor(p);
  const along = p - pass;
  const x = bbox.minX + (pass + 0.5) * (width / passes);
  const goingUp = pass % 2 === 0;
  const y = goingUp ? bbox.minY + along * height : bbox.maxY - along * height;
  return { x, y, pass, passes, heading: goingUp ? 90 : 270 };
}
