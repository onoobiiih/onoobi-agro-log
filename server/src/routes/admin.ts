// Painel administrativo: cadastros genéricos (sem alterar código), parâmetros da economia,
// relógio da simulação, auditoria, emissão de ONC, monitoramento de fretes e integrações.
import { audit } from '../audit';
import { hashPassword } from '../auth';
import { encryptSecret } from '../crypto';
import { sql, num } from '../db';
import { badRequest, notFound } from '../errors';
import { v, type Ctx, type Router } from '../http';
import { notify } from '../notify';
import { publish } from '../realtime';
import { invalidateSettings } from '../settings';
import { polygonAreaHa, validatePolygon } from '../engine/geo';

type FieldType = 'text' | 'num' | 'int' | 'bool' | 'json' | 'uuid' | 'text[]' | 'date' | `enum:${string}` | `enum[]:${string}`;
interface Entity { table: string; fields: Record<string, FieldType>; required: string[]; order: string; list?: string }

const ENTITIES: Record<string, Entity> = {
  organizations: {
    table: 'organizations', order: 'type, name', required: ['type', 'name'],
    fields: { type: 'enum:org_type', name: 'text', document: 'text', city_id: 'uuid', parent_id: 'uuid', is_npc: 'bool', status: 'text', settings: 'json' },
  },
  products: {
    table: 'products', order: 'category, name', required: ['code', 'name', 'category', 'unit', 'trailer_type', 'ref_price'],
    fields: { code: 'text', name: 'text', category: 'enum:product_category', unit: 'text', density_kg_per_unit: 'num', trailer_type: 'enum:trailer_type',
      ref_price: 'num', current_price: 'num', price_floor_pct: 'num', price_ceiling_pct: 'num', moisture_std_pct: 'num', impurity_std_pct: 'num',
      perishable: 'bool', attributes: 'json', active: 'bool' },
  },
  facilities: {
    table: 'facilities', order: 'name', required: ['org_id', 'type', 'name', 'city_id', 'capacity'],
    fields: { org_id: 'uuid', type: 'enum:facility_type', name: 'text', city_id: 'uuid', capacity: 'num', capacity_unit: 'text',
      allowed_categories: 'enum[]:product_category', single_product: 'bool', has_dryer: 'bool', has_aeration: 'bool', has_cleaner: 'bool',
      daily_in_capacity: 'num', daily_out_capacity: 'num', infinite_source: 'bool', infinite_sink: 'bool', status: 'text', map_x: 'num', map_y: 'num' },
  },
  cities: { table: 'cities', order: 'uf, name', required: ['name', 'uf', 'region', 'lat', 'lon'],
    fields: { name: 'text', uf: 'text', region: 'text', lat: 'num', lon: 'num' } },
  machine_models: {
    table: 'machine_models', order: 'category, brand, model', required: ['category', 'brand', 'model', 'price_cents'],
    fields: { category: 'text', brand: 'text', model: 'text', fictional_brand: 'bool', self_propelled: 'bool', power_hp: 'num', required_power_hp: 'num',
      work_width_m: 'num', work_speed_kmh: 'num', field_efficiency: 'num', fuel_lph: 'num', capacity: 'num', weight_kg: 'num', price_cents: 'int',
      lifespan_hours: 'num', maintenance_cents_per_hour: 'int', operations: 'text[]', rental_cents_per_hour: 'int', active: 'bool' },
  },
  crops: {
    table: 'crops', order: 'name', required: ['code', 'name', 'product_id', 'seed_rate_kg_ha', 'cycle_days', 'gdd_maturity', 't_base_c', 't_opt_c', 't_max_c', 'water_need_mm', 'drought_tolerance', 'yield_ref_t_ha'],
    fields: { code: 'text', name: 'text', product_id: 'uuid', seed_product_id: 'uuid', seed_rate_kg_ha: 'num', cycle_days: 'int', gdd_maturity: 'num',
      t_base_c: 'num', t_opt_c: 'num', t_max_c: 'num', water_need_mm: 'num', drought_tolerance: 'num', yield_ref_t_ha: 'num',
      n_kg_per_t: 'num', p2o5_kg_per_t: 'num', k2o_kg_per_t: 'num', harvest_moisture_pct: 'num', planting_windows: 'json', climate_risks: 'text[]',
      season: 'text', required_ops: 'text[]', reference_note: 'text', active: 'bool' },
  },
  recipes: {
    table: 'recipes', order: 'name', required: ['factory_id', 'name', 'output_product_id', 'output_qty', 'inputs', 'batch_hours'],
    fields: { factory_id: 'uuid', name: 'text', output_product_id: 'uuid', output_qty: 'num', inputs: 'json', byproducts: 'json',
      batch_hours: 'num', energy_kwh: 'num', cost_cents: 'int', loss_pct: 'num', max_batches_day: 'int', active: 'bool' },
  },
  operation_types: {
    table: 'operation_types', order: 'sort_order', required: ['code', 'name', 'from_states'],
    fields: { name: 'text', default_product_code: 'text', default_dose: 'num', max_rain_mm_h: 'num', max_wind_kmh: 'num', labor_h_per_ha: 'num', effects: 'json' },
  },
  land_listings: {
    table: 'land_listings', order: 'created_at DESC', required: ['city_id', 'title', 'area_ha', 'price_cents', 'soil_type', 'polygon'],
    fields: { city_id: 'uuid', title: 'text', area_ha: 'num', price_cents: 'int', soil_type: 'text', fertility: 'num', polygon: 'json', available: 'bool' },
  },
  weather_events: {
    table: 'weather_events', order: 'starts_sim DESC', required: ['type', 'starts_sim', 'ends_sim'],
    fields: { city_id: 'uuid', uf: 'text', type: 'text', intensity: 'num', starts_sim: 'date', ends_sim: 'date', note: 'text' },
  },
  game_company_map: {
    table: 'game_company_map', order: 'map_mod, game_company_id', required: ['game_company_id', 'facility_id'],
    fields: { game: 'text', map_mod: 'text', game_company_id: 'text', game_city_id: 'text', label: 'text', facility_id: 'uuid' },
  },
  game_cargo_map: {
    table: 'game_cargo_map', order: 'map_mod, game_cargo_id', required: ['game_cargo_id', 'product_id'],
    fields: { game: 'text', map_mod: 'text', game_cargo_id: 'text', product_id: 'uuid', label: 'text' },
  },
  vehicle_configs: {
    table: 'vehicle_configs', order: 'axles', required: ['code', 'name', 'axles', 'max_gross_kg', 'typical_tare_kg'],
    fields: { code: 'text', name: 'text', axles: 'int', max_gross_kg: 'num', typical_tare_kg: 'num', note: 'text' },
  },
};

function cast(t: FieldType): string {
  if (t === 'num') return '::numeric';
  if (t === 'int') return '::bigint';
  if (t === 'bool') return '::boolean';
  if (t === 'json') return '::jsonb';
  if (t === 'uuid') return '::uuid';
  if (t === 'text[]') return '::text[]';
  if (t === 'date') return '::timestamptz';
  if (t.startsWith('enum[]:')) return `::text[]::onoobi.${t.slice(7)}[]`;
  if (t.startsWith('enum:')) return `::onoobi.${t.slice(5)}`;
  return '::text';
}

function coerce(t: FieldType, val: unknown, field: string): unknown {
  if (val === null || val === '') return null;
  if (t === 'num') return v.num(val, field);
  if (t === 'int') return v.int(val, field);
  if (t === 'bool') return v.bool(val);
  if (t === 'uuid') return v.uuid(val, field);
  if (t === 'json') return typeof val === 'string' ? JSON.parse(val) : val;
  if (t === 'text[]' || t.startsWith('enum[]:')) {
    if (Array.isArray(val)) return val.map(String);
    return String(val).split(',').map((s) => s.trim()).filter(Boolean);
  }
  if (t === 'date') { const d = new Date(String(val)); if (isNaN(+d)) throw badRequest(`Data inválida em "${field}"`); return d.toISOString(); }
  return String(val);
}

const pkOf = (e: Entity) => (e.table === 'vehicle_configs' ? 'code' : e.table === 'operation_types' ? 'code' : 'id');

async function entityList(e: Entity) {
  return sql.unsafe(`SELECT to_jsonb(t) AS row FROM onoobi.${e.table} t ORDER BY ${e.order} LIMIT 1000`).then((rows: any[]) => rows.map((r) => r.row));
}

async function entityWrite(ctx: Ctx, e: Entity, id: string | null) {
  const body = await ctx.body();
  const cols: string[] = [];
  const vals: unknown[] = [];
  for (const [f, t] of Object.entries(e.fields)) {
    if (!(f in body)) continue;
    cols.push(f);
    vals.push(coerce(t, body[f], f));
  }
  if (e.table === 'land_listings' && body.polygon) {
    const err = validatePolygon(body.polygon);
    if (err) throw badRequest(err);
  }
  const pk = pkOf(e);
  if (!id) {
    if (e.table === 'products' && !cols.includes('current_price')) { cols.push('current_price'); vals.push(num(body.ref_price)); }
    if (pk === 'code' && body.code) { cols.unshift('code'); vals.unshift(String(body.code)); }
    for (const req of e.required) if (!cols.includes(req)) throw badRequest(`Campo obrigatório: ${req}`);
    const placeholders = cols.map((c, i) => `$${i + 1}${c === 'code' && pk === 'code' ? '::text' : cast(e.fields[c])}`);
    const [row] = await sql.unsafe(
      `INSERT INTO onoobi.${e.table} (${cols.join(', ')}) VALUES (${placeholders.join(', ')}) RETURNING to_jsonb(${e.table}.*) AS row`, vals);
    await audit(ctx.user!.id, 'criar', e.table, row.row[pk], null, row.row, ctx.ip);
    return row.row;
  }
  if (!cols.length) throw badRequest('Nada para atualizar');
  const [before] = await sql.unsafe(`SELECT to_jsonb(t) AS row FROM onoobi.${e.table} t WHERE ${pk} = $1`, [id]);
  if (!before) throw notFound();
  const sets = cols.map((c, i) => `${c} = $${i + 2}${cast(e.fields[c])}`);
  const [row] = await sql.unsafe(
    `UPDATE onoobi.${e.table} SET ${sets.join(', ')} WHERE ${pk} = $1 RETURNING to_jsonb(${e.table}.*) AS row`, [id, ...vals]);
  await audit(ctx.user!.id, 'editar', e.table, id, before.row, row.row, ctx.ip);
  if (e.table === 'products' && 'current_price' in body) {
    await sql`INSERT INTO product_price_history (product_id, price, source, note) VALUES (${id}, ${num(body.current_price)}, 'admin', 'Ajuste administrativo')`;
  }
  return row.row;
}

export function registerAdmin(r: Router) {
  // ---- cadastros genéricos ----
  r.get('/api/admin/entities', 'admin', () => Object.fromEntries(Object.entries(ENTITIES).map(([k, e]) => [k, { fields: e.fields, required: e.required }])));
  r.get('/api/admin/entities/:name', 'admin', (ctx) => {
    const e = ENTITIES[ctx.params.name];
    if (!e) throw notFound('Cadastro inexistente');
    return entityList(e);
  });
  r.post('/api/admin/entities/:name', 'admin', (ctx) => {
    const e = ENTITIES[ctx.params.name];
    if (!e) throw notFound('Cadastro inexistente');
    return entityWrite(ctx, e, null);
  });
  r.put('/api/admin/entities/:name/:id', 'admin', (ctx) => {
    const e = ENTITIES[ctx.params.name];
    if (!e) throw notFound('Cadastro inexistente');
    return entityWrite(ctx, e, ctx.params.id);
  });
  r.del('/api/admin/entities/:name/:id', 'admin', async (ctx) => {
    const e = ENTITIES[ctx.params.name];
    if (!e || !['weather_events', 'game_company_map', 'game_cargo_map', 'land_listings'].includes(e.table)) {
      throw badRequest('Este cadastro não pode ser excluído (desative-o)');
    }
    const [before] = await sql.unsafe(`DELETE FROM onoobi.${e.table} WHERE id = $1 RETURNING to_jsonb(${e.table}.*) AS row`, [ctx.params.id]);
    if (!before) throw notFound();
    await audit(ctx.user!.id, 'excluir', e.table, ctx.params.id, before.row, null, ctx.ip);
    return { ok: true };
  });

  // ---- usuários ----
  r.get('/api/admin/users', 'admin', () => sql`
    SELECT u.id, u.email, u.name, u.is_admin, u.status, u.is_demo, u.created_at, u.last_login_at, u.cargo,
           a.balance_cents::float8 AS balance_cents,
           COALESCE((SELECT jsonb_agg(jsonb_build_object('org_id', o.id, 'org', o.name, 'type', o.type, 'role', m.role, 'commission_pct', m.commission_pct))
                       FROM memberships m JOIN organizations o ON o.id = m.org_id WHERE m.user_id = u.id), '[]') AS orgs
      FROM users u LEFT JOIN accounts a ON a.owner_user_id = u.id AND a.kind = 'carteira'
     ORDER BY u.created_at`);

  r.post('/api/admin/users', 'admin', async (ctx) => {
    const b = await ctx.body();
    const hash = await hashPassword(v.str(b.password, 'senha', 8, 200));
    const [u] = await sql`
      INSERT INTO users (email, name, password_hash, is_admin)
      VALUES (${v.email(b.email)}, ${v.str(b.name, 'nome', 2, 80)}, ${hash}, ${v.bool(b.is_admin)})
      RETURNING id, email, name, is_admin, status`;
    await audit(ctx.user!.id, 'criar', 'users', u.id, null, u, ctx.ip);
    return u;
  });

  r.put('/api/admin/users/:id', 'admin', async (ctx) => {
    const b = await ctx.body();
    const id = v.uuid(ctx.params.id, 'id');
    const [before] = await sql`SELECT id, email, name, is_admin, status FROM users WHERE id = ${id}`;
    if (!before) throw notFound();
    if (id === ctx.user!.id && (b.status && b.status !== 'ativo' || b.is_admin === false)) throw badRequest('Você não pode suspender ou rebaixar a si mesmo');
    const status = b.status ? v.oneOf(b.status, 'status', ['ativo', 'suspenso', 'bloqueado'] as const) : before.status;
    const hash = b.password ? await hashPassword(v.str(b.password, 'senha', 8, 200)) : null;
    const [u] = await sql`
      UPDATE users SET name = ${b.name ? v.str(b.name, 'nome', 2, 80) : before.name},
             is_admin = ${b.is_admin == null ? before.is_admin : v.bool(b.is_admin)},
             status = ${status}::user_status,
             password_hash = COALESCE(${hash}, password_hash),
             token_version = token_version + ${status !== before.status || hash ? 1 : 0}
       WHERE id = ${id} RETURNING id, email, name, is_admin, status`;
    await audit(ctx.user!.id, status !== before.status ? `status_${status}` : 'editar', 'users', id, before, u, ctx.ip, b.note);
    return u;
  });

  r.post('/api/admin/orgs/:id/members', 'admin', async (ctx) => {
    const b = await ctx.body();
    const orgId = v.uuid(ctx.params.id, 'org');
    const [u] = await sql`SELECT id FROM users WHERE lower(email) = ${v.email(b.email)}`;
    if (!u) throw notFound('Usuário não encontrado');
    const role = v.oneOf(b.role, 'papel', ['proprietario', 'gestor', 'operador', 'motorista', 'visualizador'] as const);
    const pct = v.num(b.commission_pct ?? 0, 'comissão', 0, 100);
    await sql`INSERT INTO memberships (user_id, org_id, role, commission_pct) VALUES (${u.id}, ${orgId}, ${role}::member_role, ${pct})
              ON CONFLICT (user_id, org_id) DO UPDATE SET role = EXCLUDED.role, commission_pct = EXCLUDED.commission_pct`;
    await audit(ctx.user!.id, 'vincular_membro', 'organizations', orgId, null, { user: u.id, role, pct }, ctx.ip);
    return { ok: true };
  });
  r.del('/api/admin/orgs/:id/members/:userId', 'admin', async (ctx) => {
    await sql`DELETE FROM memberships WHERE org_id = ${v.uuid(ctx.params.id, 'org')} AND user_id = ${v.uuid(ctx.params.userId, 'usuário')}`;
    await audit(ctx.user!.id, 'remover_membro', 'organizations', ctx.params.id, { user: ctx.params.userId }, null, ctx.ip);
    return { ok: true };
  });

  // ---- parâmetros ----
  r.get('/api/admin/settings', 'admin', () => sql`SELECT key, value, description, updated_at FROM settings ORDER BY key`);
  r.put('/api/admin/settings/:key', 'admin', async (ctx) => {
    const b = await ctx.body();
    if (typeof b.value !== 'object' || b.value === null) throw badRequest('Informe "value" como objeto JSON');
    const [before] = await sql`SELECT value FROM settings WHERE key = ${ctx.params.key}`;
    if (!before) throw notFound('Parâmetro inexistente');
    await sql`UPDATE settings SET value = ${b.value}::jsonb, updated_at = now(), updated_by = ${ctx.user!.id} WHERE key = ${ctx.params.key}`;
    invalidateSettings();
    await audit(ctx.user!.id, 'editar', 'settings', ctx.params.key, before.value, b.value, ctx.ip);
    return { ok: true };
  });

  // ---- relógio ----
  r.get('/api/clock', 'user', async () => {
    const [c] = await sql`SELECT sim_now, time_scale::float8, paused, ticks::int, last_real_tick FROM sim_clock WHERE id = 1`;
    return c;
  });
  r.put('/api/admin/clock', 'admin', async (ctx) => {
    const b = await ctx.body();
    const [before] = await sql`SELECT sim_now, time_scale::float8, paused FROM sim_clock WHERE id = 1`;
    const scale = b.time_scale == null ? before.time_scale : v.num(b.time_scale, 'escala', 0.1, 10000);
    const paused = b.paused == null ? before.paused : v.bool(b.paused);
    const simNow = b.sim_now ? new Date(v.str(b.sim_now, 'data', 8, 40)) : null;
    if (simNow && isNaN(+simNow)) throw badRequest('Data inválida');
    const [c] = await sql`UPDATE sim_clock SET time_scale = ${scale}, paused = ${paused}, last_real_tick = now(),
                                sim_now = COALESCE(${simNow?.toISOString() ?? null}::timestamptz, sim_now)
                          WHERE id = 1 RETURNING sim_now, time_scale::float8, paused`;
    await audit(ctx.user!.id, 'relogio', 'sim_clock', '1', before, c, ctx.ip, b.note);
    publish('public', { type: 'clock', clock: c });
    return c;
  });

  // ---- auditoria ----
  r.get('/api/admin/audit', 'admin', (ctx) => {
    const limit = Math.min(500, Number(ctx.query.get('limit') ?? 200));
    return sql`SELECT a.*, u.name AS actor_name FROM audit_log a LEFT JOIN users u ON u.id = a.actor_user_id ORDER BY a.id DESC LIMIT ${limit}`;
  });

  // ---- emissão / ajuste de ONC (sempre auditado) ----
  r.post('/api/admin/wallet/grant', 'admin', async (ctx) => {
    const b = await ctx.body();
    const amount = Math.round(v.num(b.amount, 'valor', -1e9, 1e9) * 100);
    if (amount === 0) throw badRequest('Valor não pode ser zero');
    const reason = v.str(b.reason, 'motivo', 3, 200);
    const accountId = b.account_id ? v.uuid(b.account_id, 'conta')
      : b.org_id ? (await sql`SELECT org_wallet(${v.uuid(b.org_id, 'org')}) AS id`)[0].id
      : (await sql`SELECT user_wallet(${v.uuid(b.user_id, 'usuário')}) AS id`)[0].id;
    if (!accountId) throw notFound('Carteira não encontrada');
    const key = v.str(b.request_key ?? `admin:${crypto.randomUUID()}`, 'chave', 6, 120);
    const from = amount > 0 ? sql`system_account('emissao')` : sql`${accountId}::uuid`;
    const to = amount > 0 ? sql`${accountId}::uuid` : sql`system_account('emissao')`;
    const [e] = await sql`SELECT onc_transfer(${from}, ${to}, ${Math.abs(amount)}::bigint, ${amount > 0 ? 'emissao_admin' : 'recolhimento_admin'},
                                 ${'Ajuste administrativo: ' + reason}, ${key}, 'admin', NULL, ${ctx.user!.id}) AS entry`;
    await audit(ctx.user!.id, amount > 0 ? 'emitir_onc' : 'recolher_onc', 'accounts', accountId, null, { amount_cents: amount, reason }, ctx.ip);
    return { entry_id: e.entry };
  });
  r.get('/api/admin/accounts', 'admin', () => sql`
    SELECT a.id, a.kind, a.name, a.balance_cents::float8, a.allow_negative, a.owner_org_id, a.owner_user_id
      FROM accounts a ORDER BY a.owner_user_id IS NOT NULL, a.owner_org_id IS NOT NULL, a.kind, a.name`);

  // ---- monitor de fretes ----
  r.get('/api/admin/loads', 'admin', (ctx) => {
    const status = ctx.query.get('verificacao');
    return sql`
      SELECT l.id, l.code, l.status, l.quantity::float8, l.verification_status, l.verification, l.net_payment_cents::float8,
             l.damage_pct::float8, l.reserved_sim, l.delivered_sim, o.code AS order_code, p.name AS product, u.name AS driver,
             v.plate, fo.name AS origin, fd.name AS destination
        FROM freight_loads l JOIN freight_orders o ON o.id = l.order_id JOIN products p ON p.id = o.product_id
        JOIN users u ON u.id = l.driver_user_id JOIN vehicles v ON v.id = l.vehicle_id
        JOIN facilities fo ON fo.id = o.origin_facility_id JOIN facilities fd ON fd.id = o.destination_facility_id
       ${status ? sql`WHERE l.verification_status = ${status}` : sql``}
       ORDER BY l.updated_at DESC LIMIT 300`;
  });
  r.post('/api/admin/loads/:id/review', 'admin', async (ctx) => {
    const b = await ctx.body();
    const decision = v.oneOf(b.decision, 'decisão', ['verificada', 'rejeitada'] as const);
    const id = v.uuid(ctx.params.id, 'carga');
    const [l] = await sql`UPDATE freight_loads SET verification_status = ${decision},
                            verification = verification || ${{ revisao_admin: { por: ctx.user!.name, em: new Date().toISOString(), nota: b.note ?? null } }}::jsonb
                          WHERE id = ${id} AND status = 'entregue' RETURNING id, code, driver_user_id`;
    if (!l) throw notFound('Carga entregue não encontrada');
    await audit(ctx.user!.id, `revisao_${decision}`, 'freight_loads', id, null, { note: b.note }, ctx.ip);
    await notify({ userId: l.driver_user_id, kind: 'revisao_entrega', severity: decision === 'verificada' ? 'sucesso' : 'alerta',
      title: `Entrega ${l.code} ${decision === 'verificada' ? 'validada' : 'rejeitada'} pela administração`, body: b.note ?? '', link: `/cargas/${id}` });
    return { ok: true };
  });

  // Entrega retida pela telemetria: a administração pode liberar após análise
  r.post('/api/admin/loads/:id/force-deliver', 'admin', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'carga');
    const b = await ctx.body();
    const note = v.str(b.note, 'justificativa', 5, 300);
    const [res] = await sql`SELECT freight_deliver(${id}, ${v.num(b.damage_pct ?? 0, 'avaria', 0, 100)}::numeric,
                              ${{ revisao_admin: { por: ctx.user!.name, nota: note, em: new Date().toISOString() } }}::jsonb, 'verificada', 'admin', ${ctx.user!.id}) AS r`;
    await audit(ctx.user!.id, 'liberar_entrega', 'freight_loads', id, null, { note }, ctx.ip);
    const { afterDelivery } = await import('./freights');
    await afterDelivery(id, res.r);
    return res.r;
  });

  // Empresas e cargas do jogo vistas pela telemetria (para cadastrar correspondências)
  r.get('/api/admin/game/seen', 'admin', () => sql`
    SELECT data->>'source_company_id' AS source_company_id, data->>'source_company' AS source_company, data->>'source_city_id' AS source_city_id,
           data->>'destination_company_id' AS destination_company_id, data->>'destination_company' AS destination_company,
           data->>'destination_city_id' AS destination_city_id, data->>'cargo_id' AS cargo_id, data->>'cargo' AS cargo, MAX(at) AS last_seen, COUNT(*)::int AS vezes
      FROM telemetry_events WHERE type = 'trabalho_iniciado'
     GROUP BY 1,2,3,4,5,6,7,8 ORDER BY last_seen DESC LIMIT 200`);

  // ---- Discord ----
  r.get('/api/admin/discord', 'admin', () => sql`
    SELECT d.id, d.org_id, o.name AS org, d.channel, d.active, d.created_at FROM discord_webhooks d LEFT JOIN organizations o ON o.id = d.org_id`);
  r.post('/api/admin/discord', 'admin', async (ctx) => {
    const b = await ctx.body();
    const url = v.str(b.url, 'url', 20, 300);
    if (!/^https:\/\/(discord\.com|discordapp\.com)\/api\/webhooks\//.test(url)) throw badRequest('URL de webhook do Discord inválida');
    const channel = v.oneOf(b.channel, 'canal', ['fretes', 'entregas', 'producao', 'comunicados', 'urgentes'] as const);
    const [d] = await sql`INSERT INTO discord_webhooks (org_id, channel, url_enc) VALUES (${v.optUuid(b.org_id, 'org')}, ${channel}, ${encryptSecret(url)}) RETURNING id`;
    await audit(ctx.user!.id, 'criar', 'discord_webhooks', d.id, null, { channel, org_id: b.org_id ?? null }, ctx.ip);
    return d;
  });
  r.del('/api/admin/discord/:id', 'admin', async (ctx) => {
    await sql`DELETE FROM discord_webhooks WHERE id = ${v.uuid(ctx.params.id, 'id')}`;
    await audit(ctx.user!.id, 'excluir', 'discord_webhooks', ctx.params.id, null, null, ctx.ip);
    return { ok: true };
  });

  // ---- comunicado geral ----
  r.post('/api/admin/broadcast', 'admin', async (ctx) => {
    const b = await ctx.body();
    const title = v.str(b.title, 'título', 3, 120);
    const body = v.optStr(b.body, 'mensagem', 1000) ?? '';
    const orgs = await sql`SELECT id FROM organizations WHERE status = 'ativa' AND NOT is_npc`;
    for (const o of orgs) await notify({ orgId: o.id, kind: 'comunicado', title, body, severity: 'info' });
    const users = await sql`SELECT id FROM users WHERE status = 'ativo' AND id NOT IN (SELECT user_id FROM memberships)`;
    for (const u of users) await notify({ userId: u.id, kind: 'comunicado', title, body, severity: 'info' });
    if (b.discord) await notify({ orgId: orgs[0]?.id, kind: 'comunicado_discord', title, body, discord: 'comunicados', dedupeKey: `broadcast:${Date.now()}` });
    await audit(ctx.user!.id, 'comunicado', 'notifications', null, null, { title, body }, ctx.ip);
    return { enviados: orgs.length + users.length };
  });

  // ---- talhões (desenho) ----
  r.post('/api/admin/properties/:id/fields', 'admin', async (ctx) => {
    const b = await ctx.body();
    const err = validatePolygon(b.polygon);
    if (err) throw badRequest(err);
    const area = polygonAreaHa(b.polygon);
    const [f] = await sql`
      INSERT INTO fields (property_id, name, polygon, area_ha, soil_type, fertility)
      VALUES (${v.uuid(ctx.params.id, 'propriedade')}, ${v.str(b.name, 'nome', 1, 60)}, ${b.polygon}::jsonb, ${area},
              ${v.oneOf(b.soil_type ?? 'argiloso', 'solo', ['argiloso', 'medio', 'arenoso'] as const)}, ${v.num(b.fertility ?? 60, 'fertilidade', 0, 100)})
      RETURNING id, area_ha::float8`;
    await audit(ctx.user!.id, 'criar', 'fields', f.id, null, { polygon: b.polygon, area }, ctx.ip);
    return f;
  });
}
