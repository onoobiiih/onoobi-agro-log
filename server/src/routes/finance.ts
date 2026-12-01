// Carteiras ONOOBI COINS, extrato, transferências, ONOOBI BANK e demonstrativos.
import { audit } from '../audit';
import { sql, num } from '../db';
import { badRequest, forbidden, notFound } from '../errors';
import { rateLimit, v, type Ctx, type Router } from '../http';
import { notify } from '../notify';
import { allSettings } from '../settings';
import { resaleValueCents } from '../engine/operations';

/** Contas que o usuário pode ver/movimentar: a própria carteira e as das organizações onde é gestor ou proprietário. */
async function accessibleAccounts(ctx: Ctx, write = false) {
  return sql`
    SELECT a.id, a.kind, a.name, a.balance_cents::float8, a.owner_org_id, a.owner_user_id, o.type AS org_type, o.name AS org_name
      FROM accounts a LEFT JOIN organizations o ON o.id = a.owner_org_id
     WHERE a.kind = 'carteira' AND (a.owner_user_id = ${ctx.user!.id}
        OR a.owner_org_id IN (SELECT org_id FROM memberships WHERE user_id = ${ctx.user!.id}
                               AND role IN ${write ? sql(['proprietario', 'gestor']) : sql(['proprietario', 'gestor', 'operador', 'visualizador'])}))
        ${ctx.user!.is_admin && !write ? sql`OR (a.owner_user_id IS NULL AND a.owner_org_id IS NULL)` : sql``}
     ORDER BY a.owner_user_id IS NULL, o.type, a.name`;
}

async function assertAccount(ctx: Ctx, accountId: string, write = false) {
  const rows = await accessibleAccounts(ctx, write);
  if (ctx.user!.is_admin && !write) return;
  if (!rows.some((a: any) => a.id === accountId)) throw forbidden('Você não tem acesso a esta carteira');
}

export function registerFinance(r: Router) {
  r.get('/api/wallets', 'user', (ctx) => accessibleAccounts(ctx));

  r.get('/api/wallets/:id/statement', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'conta');
    await assertAccount(ctx, id);
    const limit = Math.min(500, Number(ctx.query.get('limit') ?? 100));
    return sql`SELECT id, entry_id, at, sim_at, kind, description, amount_cents::float8, balance_after_cents::float8, counterparty, ref_type, ref_id
                 FROM account_statement WHERE account_id = ${id} ORDER BY id DESC LIMIT ${limit}`;
  });

  r.post('/api/wallets/transfer', 'user', async (ctx) => {
    rateLimit(`transfer:${ctx.user!.id}`, 30, 60_000);
    const b = await ctx.body();
    const from = v.uuid(b.from_account_id, 'conta de origem');
    await assertAccount(ctx, from, true);
    let to: string | null = null;
    if (b.to_org_id) to = (await sql`SELECT org_wallet(${v.uuid(b.to_org_id, 'destino')}) AS id`)[0].id;
    else if (b.to_email) to = (await sql`SELECT user_wallet(id) AS id FROM users WHERE lower(email) = ${v.email(b.to_email)}`)[0]?.id ?? null;
    if (!to) throw notFound('Destinatário não encontrado');
    const amount = Math.round(v.num(b.amount, 'valor', 0.01, 1e9) * 100);
    const desc = v.str(b.description ?? 'Transferência', 'descrição', 1, 140);
    const key = `transf:${ctx.user!.id}:${v.str(b.request_key ?? crypto.randomUUID(), 'chave', 6, 120)}`;
    const [e] = await sql`SELECT onc_transfer(${from}, ${to}, ${amount}::bigint, 'transferencia', ${desc}, ${key}, NULL, NULL, ${ctx.user!.id}) AS id`;
    await audit(ctx.user!.id, 'transferencia', 'accounts', from, null, { to, amount }, ctx.ip);
    const [dest] = await sql`SELECT owner_user_id, owner_org_id FROM accounts WHERE id = ${to}`;
    await notify({ userId: dest.owner_user_id, orgId: dest.owner_org_id, kind: 'transferencia_recebida', severity: 'sucesso',
      title: `Você recebeu ${(amount / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 })} ONC`, body: `${desc} — de ${ctx.user!.name}` });
    return { entry_id: e.id };
  });

  // ---------------- ONOOBI BANK ----------------
  r.get('/api/loans', 'user', async (ctx) => {
    const accounts = (await accessibleAccounts(ctx)).map((a: any) => a.id);
    if (!accounts.length) return [];
    return sql`SELECT l.*, l.principal_cents::float8, l.outstanding_cents::float8, l.interest_paid_cents::float8, l.principal_paid_cents::float8,
                      l.rate_monthly_pct::float8, a.name AS account_name
                 FROM loans l JOIN accounts a ON a.id = l.borrower_account_id
                WHERE l.borrower_account_id IN ${sql(accounts)} ORDER BY l.created_at DESC`;
  });

  r.post('/api/loans', 'user', async (ctx) => {
    const b = await ctx.body();
    const acc = v.uuid(b.account_id, 'conta');
    await assertAccount(ctx, acc, true);
    const s = await allSettings();
    const months = v.int(b.months, 'prazo', 1, num(s.banco?.prazo_max_meses ?? 60));
    const amount = Math.round(v.num(b.amount, 'valor', 100, 1e8) * 100);
    const kind = v.oneOf(b.kind ?? 'emprestimo', 'tipo', ['emprestimo', 'custeio_safra'] as const);
    const rate = num(s.banco?.juros_mensal_pct ?? 1.5) * (kind === 'custeio_safra' ? 0.7 : 1);
    const [l] = await sql`SELECT loan_create(${acc}, ${amount}::bigint, ${rate}::numeric, ${months}::int, ${kind}, ${v.optStr(b.purpose, 'finalidade', 140)},
                                             ${ctx.user!.id}, ${`emprestimo:${v.str(b.request_key ?? crypto.randomUUID(), 'chave', 6, 120)}`}) AS id`;
    await audit(ctx.user!.id, 'emprestimo', 'loans', l.id, null, { amount, months, rate }, ctx.ip);
    return { id: l.id, rate_monthly_pct: rate };
  });

  r.post('/api/loans/:id/pay', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'empréstimo');
    const [l] = await sql`SELECT borrower_account_id FROM loans WHERE id = ${id}`;
    if (!l) throw notFound();
    await assertAccount(ctx, l.borrower_account_id, true);
    const b = await ctx.body();
    const amount = Math.round(v.num(b.amount, 'valor', 0.01, 1e9) * 100);
    const [p] = await sql`SELECT loan_pay(${id}, ${amount}::bigint, ${ctx.user!.id}, ${`pagamento:${id}:${v.str(b.request_key ?? crypto.randomUUID(), 'chave', 6, 120)}`}) AS paid`;
    return { paid_cents: num(p.paid) };
  });

  // ---------------- Demonstrativos ----------------
  r.get('/api/finance/:accountId/summary', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.accountId, 'conta');
    await assertAccount(ctx, id);
    const days = Math.min(365, Number(ctx.query.get('dias') ?? 30));
    const [acc] = await sql`SELECT id, name, balance_cents::float8, owner_org_id, owner_user_id FROM accounts WHERE id = ${id}`;
    if (!acc) throw notFound();
    const byKind = await sql`
      SELECT kind, SUM(amount_cents) FILTER (WHERE amount_cents > 0)::float8 AS entradas, -SUM(amount_cents) FILTER (WHERE amount_cents < 0)::float8 AS saidas
        FROM account_statement WHERE account_id = ${id} AND sim_at >= sim_now() - make_interval(days => ${days}) GROUP BY kind ORDER BY kind`;
    const daily = await sql`
      SELECT date_trunc('day', sim_at) AS dia, SUM(amount_cents) FILTER (WHERE amount_cents > 0)::float8 AS entradas,
             -SUM(amount_cents) FILTER (WHERE amount_cents < 0)::float8 AS saidas,
             (array_agg(balance_after_cents ORDER BY id DESC))[1]::float8 AS saldo
        FROM account_statement WHERE account_id = ${id} AND sim_at >= sim_now() - make_interval(days => ${days})
       GROUP BY 1 ORDER BY 1`;
    // Contas a receber / a pagar a partir de compromissos abertos
    const org = acc.owner_org_id;
    const receivable = org ? await sql`
      SELECT 'venda' AS tipo, code AS ref, escrow_remaining_cents::float8 AS valor FROM trade_orders
       WHERE seller_org_id = ${org} AND status IN ('aguardando_transporte','em_transporte') AND escrow_remaining_cents > 0` : [];
    const payable = await sql`
      SELECT 'emprestimo' AS tipo, kind AS ref, outstanding_cents::float8 AS valor FROM loans WHERE borrower_account_id = ${id} AND status = 'ativo'`;
    const custody = org ? await sql`
      SELECT 'custodia_frete' AS tipo, code AS ref, escrow_remaining_cents::float8 AS valor FROM freight_orders
       WHERE contractor_org_id = ${org} AND status IN ('aberto','em_andamento') AND escrow_remaining_cents > 0
      UNION ALL
      SELECT 'custodia_compra', code, escrow_remaining_cents::float8 FROM trade_orders
       WHERE buyer_org_id = ${org} AND status IN ('aguardando_transporte','em_transporte') AND escrow_remaining_cents > 0` : [];
    // Patrimônio (estimado)
    let assets: Record<string, number> = { saldo: acc.balance_cents };
    if (org) {
      const machines = await sql`SELECT mm.price_cents::float8 AS p, m.hour_meter::float8 AS h, mm.lifespan_hours::float8 AS l, m.condition_pct::float8 AS c
                                   FROM machines m JOIN machine_models mm ON mm.id = m.model_id WHERE m.org_id = ${org} AND m.ownership <> 'alugada'`;
      const [stock] = await sql`SELECT COALESCE(SUM(l.quantity * p.current_price), 0)::float8 * 100 AS v FROM stock_lots l
                                  JOIN facilities f ON f.id = l.facility_id JOIN products p ON p.id = l.product_id WHERE f.org_id = ${org}`;
      const [land] = await sql`SELECT COALESCE(SUM(purchase_cents), 0)::float8 AS v FROM properties WHERE org_id = ${org}`;
      const [veh] = await sql`SELECT COALESCE(SUM(purchase_value_cents * 0.7 * condition_pct / 100), 0)::float8 AS v FROM vehicles WHERE owner_org_id = ${org} AND status <> 'vendido'`;
      assets = {
        ...assets,
        maquinas: machines.reduce((s: number, m: any) => s + resaleValueCents(m.p, m.h, m.l, m.c), 0),
        estoques: Math.round(stock.v), terras: land.v, caminhoes: Math.round(veh.v),
        custodias: custody.reduce((s: number, c: any) => s + c.valor, 0),
      };
    }
    const liabilities = payable.reduce((s: number, p: any) => s + p.valor, 0);
    const totalAssets = Object.values(assets).reduce((a, b) => a + b, 0);
    const receitas = byKind.reduce((s: number, k: any) => s + num(k.entradas), 0);
    const despesas = byKind.reduce((s: number, k: any) => s + num(k.saidas), 0);
    return {
      conta: acc, periodo_dias: days,
      dre: { receitas, despesas, resultado: receitas - despesas, por_tipo: byKind },
      fluxo_caixa: daily, contas_a_receber: receivable, contas_a_pagar: payable, custodias: custody,
      patrimonio: { ativos: assets, total_ativos: totalAssets, passivos: liabilities, patrimonio_liquido: totalAssets - liabilities,
                    observacao: 'Máquinas e caminhões pelo valor de revenda estimado; estoques pelo preço virtual vigente; terras pelo valor de compra.' },
    };
  });
}
