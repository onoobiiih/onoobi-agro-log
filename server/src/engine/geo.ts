// Geografia REAL (lat/lon). Não usar com coordenadas do ETS2 — veja engine/telemetry.ts.

const EARTH_RADIUS_KM = 6371;

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * Distância rodoviária ESTIMADA: linha reta × fator rodoviário (padrão 1,25).
 * Sempre apresentar como "estimada". Distâncias verificadas vêm da telemetria.
 * Mesma cidade: mínimo de 15 km (deslocamento entre unidades).
 */
export function estimatedRoadKm(lat1: number, lon1: number, lat2: number, lon2: number, roadFactor = 1.25): number {
  const straight = haversineKm(lat1, lon1, lat2, lon2);
  return Math.max(15, Math.round(straight * roadFactor));
}

/** Área de polígono em hectares (coordenadas locais em metros) — fórmula do laço (shoelace). */
export function polygonAreaHa(points: [number, number][]): number {
  if (points.length < 3) return 0;
  let s = 0;
  for (let i = 0; i < points.length; i++) {
    const [x1, y1] = points[i];
    const [x2, y2] = points[(i + 1) % points.length];
    s += x1 * y2 - x2 * y1;
  }
  return Math.abs(s) / 2 / 10_000;
}

/** Valida um polígono simples desenhado pelo usuário. */
export function validatePolygon(points: unknown): string | null {
  if (!Array.isArray(points) || points.length < 3 || points.length > 200) return 'O talhão precisa de 3 a 200 vértices';
  for (const p of points) {
    if (!Array.isArray(p) || p.length !== 2 || !p.every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 50_000)) {
      return 'Vértices inválidos (use [x, y] em metros, entre 0 e 50.000)';
    }
  }
  // Rejeita autointerseção entre arestas não adjacentes
  const pts = points as [number, number][];
  const n = pts.length;
  const cross = (a: number[], b: number[], c: number[]) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const intersects = (p1: number[], p2: number[], p3: number[], p4: number[]) => {
    const d1 = cross(p3, p4, p1), d2 = cross(p3, p4, p2), d3 = cross(p1, p2, p3), d4 = cross(p1, p2, p4);
    return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
  };
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (Math.abs(i - j) <= 1 || (i === 0 && j === n - 1)) continue;
      if (intersects(pts[i], pts[(i + 1) % n], pts[j], pts[(j + 1) % n])) return 'O contorno do talhão se cruza';
    }
  }
  if (polygonAreaHa(pts) < 0.5) return 'Área mínima de 0,5 ha';
  return null;
}
