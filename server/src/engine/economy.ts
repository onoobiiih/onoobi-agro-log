// Economia dinâmica: preços virtuais respondem a oferta e demanda dentro de limites
// definidos pelo administrador (para evitar inflação descontrolada).

export interface PriceStepInput {
  current: number;           // preço virtual atual (ONC/unidade)
  ref: number;               // preço de referência definido pelo admin
  floorPct: number;          // piso em % do ref
  ceilingPct: number;        // teto em % do ref
  supply: number;            // estoque disponível no sistema
  demand: number;            // necessidades abertas (pedidos, produção, fretes)
  sensitivity: number;       // 0..1
  maxDailyPct: number;       // variação máxima por dia simulado
  days: number;              // dias simulados decorridos
  realRef?: number | null;   // referência do mercado real convertida para ONC (índice), se houver
  realWeight?: number;       // 0..1 influência do mercado real
}

export function nextPrice(i: PriceStepInput): { price: number; pctChange: number; imbalance: number } {
  const total = i.supply + i.demand;
  const imbalance = total > 0 ? (i.demand - i.supply) / total : 0; // -1 (sobra) .. +1 (falta)
  const dailyPct = Math.max(-i.maxDailyPct, Math.min(i.maxDailyPct, imbalance * i.sensitivity * i.maxDailyPct * 2));
  const days = Math.max(0, i.days);
  let price = i.current * Math.pow(1 + dailyPct / 100, days);
  if (i.realRef && i.realRef > 0 && i.realWeight && i.realWeight > 0) {
    const w = Math.min(1, i.realWeight * Math.min(1, days));
    price = price * (1 - w) + i.realRef * w;
  }
  // Limite de variação total por ciclo
  const maxMove = i.current * (Math.pow(1 + i.maxDailyPct / 100, Math.max(days, 1)) - 1);
  price = Math.max(i.current - maxMove, Math.min(i.current + maxMove, price));
  // Piso e teto
  price = Math.max(i.ref * (i.floorPct / 100), Math.min(i.ref * (i.ceilingPct / 100), price));
  const rounded = Math.round(price * 10000) / 10000;
  return { price: rounded, pctChange: i.current > 0 ? ((rounded - i.current) / i.current) * 100 : 0, imbalance };
}

/** Converte cotação real em R$ para o índice ONC (não é câmbio: ONC não tem valor monetário real). */
export function realToOncIndex(valueBrl: number, unit: string, factor: number): number | null {
  // Unidades aceitas para conversão por kg
  if (unit === 'R$/sc 60 kg') return (valueBrl / 60) * factor;
  if (unit === 'R$/sc 50 kg') return (valueBrl / 50) * factor;
  if (unit === 'R$/t') return (valueBrl / 1000) * factor;
  if (unit === 'R$/kg' || unit === 'R$/L') return valueBrl * factor;
  return null;
}
