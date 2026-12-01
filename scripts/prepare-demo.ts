// Coloca o mundo demonstrativo "em movimento" antes da captura da demonstração web:
// operações agrícolas em andamento (a fila do pátio já vem do seed).
// Uso: BASE=http://localhost:8080 bun scripts/prepare-demo.ts   (servidor recém-semeado)

const BASE = process.env.BASE ?? 'http://localhost:8080';
const tokens: Record<string, string> = {};
async function api(path: string, opts: { body?: unknown; as?: string; method?: string; headers?: Record<string, string>; raw?: string } = {}) {
  const res = await fetch(BASE + path, {
    method: opts.method ?? (opts.body !== undefined || opts.raw ? 'POST' : 'GET'),
    headers: { 'content-type': 'application/json', ...(opts.as ? { authorization: `Bearer ${tokens[opts.as]}` } : {}), ...(opts.headers ?? {}) },
    body: opts.raw ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
  });
  const j = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${path}: ${res.status} ${JSON.stringify(j)}`);
  return j;
}
for (const u of ['admin', 'produtor']) tokens[u] = (await api('/api/auth/login', { body: { email: `${u}@onoobi.demo`, password: 'onoobi123' } })).token;

// ---- Fazenda: três operações em andamento ----
const me = await api('/api/me', { as: 'produtor' });
const faz = me.organizations.find((o: any) => o.type === 'fazenda').id;
const farm = await api(`/api/farms/${faz}`, { as: 'produtor' });
const field = (n: string) => farm.fields.find((f: any) => f.name === n).id;
const mach = (m: string) => farm.machines.find((x: any) => x.model === m).id;
await api(`/api/fields/${field('Talhão Sul')}/operations`, { as: 'produtor', body: { op_code: 'colheita', machine_id: mach('C-7 Axial'), implement_id: mach('Draper 30 pés') } });
await api(`/api/fields/${field('Talhão Leste')}/operations`, { as: 'produtor', body: { op_code: 'plantio_direto', machine_id: mach('4x4 260'), implement_id: mach('PL-24 (24 linhas)'), crop_code: 'soja' } });
await api(`/api/fields/${field('Talhão do Córrego')}/operations`, { as: 'produtor', body: { op_code: 'dessecacao', machine_id: mach('D-40 pulverizador') } });
console.log('operações iniciadas');

// ---- Motoristas: ficam como o seed deixou (João carregando no Silo 1, Maria na fila atrás dele).
// A jornada completa (nota, GPS, descarga) é registrada depois pelo scripts/capture-demo.mjs.
// ---- Avança algumas horas simuladas e volta ao ritmo da demonstração ----
await api('/api/admin/clock', { as: 'admin', method: 'PUT', body: { time_scale: 720 } });
await Bun.sleep(Number(process.env.WAIT_MS ?? 14_000));
await api('/api/admin/clock', { as: 'admin', method: 'PUT', body: { time_scale: 60 } });
const after = await api(`/api/farms/${faz}`, { as: 'produtor' });
for (const f of after.fields) if (f.operation) console.log(`${f.name}: ${f.operation.op_name} ${(100 * f.operation.area_done_ha / f.operation.area_total_ha).toFixed(0)}%`);
