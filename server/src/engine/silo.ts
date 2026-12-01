// Regras de silos usadas em pré-visualizações (o banco aplica as mesmas regras de forma definitiva).

export type OccupancyColor = 'verde' | 'amarelo' | 'laranja' | 'vermelho';

export function occupancyColor(pct: number, t = { amarelo: 70, laranja: 85, vermelho: 95 }, critical = false): OccupancyColor {
  if (critical || pct >= t.vermelho) return 'vermelho';
  if (pct >= t.laranja) return 'laranja';
  if (pct >= t.amarelo) return 'amarelo';
  return 'verde';
}

/** Quebra de secagem: Q × (Ui − Uf) / (100 − Uf) + quebra técnica (% de Q). */
export function dryingShrink(qty: number, moistureIn: number, moistureOut: number, technicalPct = 0.3): number {
  if (moistureIn <= moistureOut) return 0;
  return qty * (moistureIn - moistureOut) / (100 - moistureOut) + qty * technicalPct / 100;
}

/**
 * Risco de deterioração diário (0..1) pela combinação umidade × temperatura:
 * grãos úmidos e quentes se deterioram rápido; aeração reduz a temperatura.
 */
export function deteriorationRisk(moisturePct: number, stdMoisture: number, temperatureC: number): number {
  const excess = Math.max(0, moisturePct - stdMoisture);
  const heat = Math.max(0, temperatureC - 18);
  return Math.min(1, (excess / 6) * (heat / 15));
}

export function nextQuality(current: string, risk: number, rnd: number): string {
  if (risk < 0.15 || rnd > risk) return current;
  const order = ['A', 'B', 'C', 'fora_padrao'];
  const i = order.indexOf(current);
  return order[Math.min(order.length - 1, i + 1)];
}
