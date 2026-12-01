// Precificação de fretes inspirada no transporte rodoviário brasileiro.
// Todos os valores em ONC (moeda virtual). Parâmetros vêm de settings.fretes.custos.

export interface FreightCostParams {
  diesel_onc_l: number;
  consumo_km_l: Record<string, number>;
  pedagio_onc_por_eixo_100km: number;
  pneus_onc_por_eixo_km: number;
  manutencao_onc_km: number;
  depreciacao_onc_km: number;
  seguro_pct_valor_carga: number;
  mao_de_obra_onc_hora: number;
  velocidade_media_kmh: number;
  horas_carga_descarga: number;
  fator_retorno_vazio: number;
  margem_pct: number;
  fator_rodoviario?: number;
  axles_padrao?: number;
  config_padrao?: string;
}

export interface AnttFloor {
  active: boolean;
  ccd: number;            // coeficiente de custo de deslocamento (R$/km)
  cc: number;             // coeficiente de carga e descarga (R$)
  onc_per_real: number;   // fator de índice ONC por real (não é câmbio)
}

export interface FreightQuoteInput {
  distanceKm: number;
  tonsPerTrip: number;          // carga líquida típica por viagem
  cargoValuePerTon: number;     // ONC/t (para o seguro)
  configCode: string;
  axles: number;
  month: number;                // 1..12 (sazonalidade agrícola)
  seasonality?: Record<string, number>;
  demandFactor?: number;        // oferta x demanda de motoristas (0,7..1,6)
  backhaul?: boolean;           // há carga de retorno?
  antt?: AnttFloor | null;
}

export interface FreightQuote {
  receitaBrutaViagem: number;
  despesasViagem: number;
  lucroViagem: number;
  valorTonelada: number;
  valorKm: number;
  margemPct: number;
  componentes: Record<string, number>;
  fatores: { sazonalidade: number; demanda: number; retornoVazioKm: number };
  pisoAntt: { aplicado: boolean; valorViagem: number | null; aviso?: string };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function tripCosts(p: FreightCostParams, distanceKm: number, configCode: string, axles: number, tons: number,
                          cargoValuePerTon: number, backhaul: boolean) {
  const emptyKm = backhaul ? 0 : distanceKm * p.fator_retorno_vazio;
  const totalKm = distanceKm + emptyKm;
  const kmL = p.consumo_km_l[configCode] ?? 2.4;
  const hours = totalKm / p.velocidade_media_kmh + p.horas_carga_descarga;
  const c = {
    combustivel: (totalKm / kmL) * p.diesel_onc_l,
    pedagios: (totalKm / 100) * p.pedagio_onc_por_eixo_100km * axles,
    pneus: totalKm * p.pneus_onc_por_eixo_km * axles,
    manutencao: totalKm * p.manutencao_onc_km,
    depreciacao: totalKm * p.depreciacao_onc_km,
    seguro: tons * cargoValuePerTon * (p.seguro_pct_valor_carga / 100),
    maoDeObra: hours * p.mao_de_obra_onc_hora,
  };
  const total = Object.values(c).reduce((a, b) => a + b, 0);
  return { componentes: Object.fromEntries(Object.entries(c).map(([k, v]) => [k, round2(v)])), total, emptyKm, hours };
}

export function quoteFreight(input: FreightQuoteInput, p: FreightCostParams): FreightQuote {
  if (!(input.distanceKm > 0)) throw new Error('Distância inválida');
  if (!(input.tonsPerTrip > 0)) throw new Error('Carga por viagem inválida');
  const backhaul = !!input.backhaul;
  const costs = tripCosts(p, input.distanceKm, input.configCode, input.axles, input.tonsPerTrip, input.cargoValuePerTon, backhaul);
  const season = input.seasonality?.[String(input.month)] ?? 1;
  const demand = Math.min(1.6, Math.max(0.7, input.demandFactor ?? 1));
  let revenue = costs.total * (1 + p.margem_pct / 100) * season * demand;

  let piso: FreightQuote['pisoAntt'] = { aplicado: false, valorViagem: null };
  if (input.antt?.active) {
    if (input.antt.ccd <= 0 && input.antt.cc <= 0) {
      piso = { aplicado: false, valorViagem: null, aviso: 'Piso ANTT ativo, mas sem coeficientes cadastrados para esta configuração' };
    } else {
      const floor = (input.antt.ccd * input.distanceKm + input.antt.cc) * input.antt.onc_per_real;
      piso = { aplicado: floor > revenue, valorViagem: round2(floor) };
      revenue = Math.max(revenue, floor);
    }
  }

  const profit = revenue - costs.total;
  return {
    receitaBrutaViagem: round2(revenue),
    despesasViagem: round2(costs.total),
    lucroViagem: round2(profit),
    valorTonelada: round2(revenue / input.tonsPerTrip),
    valorKm: round2(revenue / input.distanceKm),
    margemPct: round2(revenue > 0 ? (profit / revenue) * 100 : 0),
    componentes: costs.componentes,
    fatores: { sazonalidade: season, demanda: round2(demand), retornoVazioKm: Math.round(costs.emptyKm) },
    pisoAntt: piso,
  };
}

/**
 * Rentabilidade estimada para UM motorista específico, dado o valor por tonelada
 * já fixado na ordem e o conjunto veicular dele.
 */
export function driverProfitEstimate(p: FreightCostParams, pricePerTon: number, distanceKm: number, configCode: string,
                                     axles: number, tons: number, cargoValuePerTon: number) {
  const revenue = pricePerTon * tons;
  const costs = tripCosts(p, distanceKm, configCode, axles, tons, cargoValuePerTon, false);
  // seguro é do contratante na prática; mantemos fora do custo do motorista
  const driverCost = costs.total - costs.componentes.seguro;
  return {
    receita: round2(revenue),
    custos: round2(driverCost),
    lucro: round2(revenue - driverCost),
    margemPct: round2(revenue > 0 ? ((revenue - driverCost) / revenue) * 100 : 0),
    componentes: costs.componentes,
  };
}

/** Índice de demanda: mais toneladas abertas por motorista ativo → frete mais caro. */
export function demandFactor(openTons: number, activeDrivers: number): number {
  const tonsPerDriver = openTons / Math.max(1, activeDrivers);
  // 0–300 t/motorista → 0,9–1,3
  return Math.min(1.4, Math.max(0.85, 0.9 + (tonsPerDriver / 300) * 0.4));
}
