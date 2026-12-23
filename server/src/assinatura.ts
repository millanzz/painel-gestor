// Assinatura do próprio Painel Gestor: faturas mensais de cada exibidora.
// Provedores: Asaas (cobra de verdade), "simulado" (demonstração) e "manual"
// (o dono do sistema recebe por fora e dá baixa em Configurações → Plano).
import { timingSafeEqual } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { addDays, addMonths, digitos, maxIso, mesclarConfig, PLANOS, today, type ConfigEmpresa } from '@shared';
import { autenticado, situacaoPlano, type Ctx } from './contexto';
import { pool, q, q1, tx, type Db } from './db';
import { env } from './env';
import { ErroApi, invalido, proibido } from './http';

export const modoCobranca = () => (env.asaasKey ? 'asaas' : env.cobrancaSimulada ? 'simulado' : 'manual') as 'asaas' | 'simulado' | 'manual';

async function asaas(metodo: string, rota: string, corpo?: unknown) {
  let r: globalThis.Response, d: any;
  try {
    r = await fetch(env.asaasUrl + rota, { method: metodo, headers: { access_token: env.asaasKey, 'Content-Type': 'application/json', 'User-Agent': 'PainelGestor' }, body: corpo ? JSON.stringify(corpo) : undefined, signal: AbortSignal.timeout(20_000) });
    d = await r.json().catch(() => ({}));
  } catch { throw new ErroApi(502, 'O serviço de cobrança não respondeu. Tente de novo em alguns minutos.'); }
  if (!r.ok) throw invalido(`Cobrança: ${d?.errors?.[0]?.description || `erro ${r.status}`}`);
  return d;
}

async function gravarPlano(db: Db, empresaId: string, mudar: (p: ConfigEmpresa['plano']) => Partial<ConfigEmpresa['plano']>) {
  const e = await q1<any>(db, 'SELECT config FROM empresas WHERE id = $1 FOR UPDATE', [empresaId]);
  const atual = mesclarConfig(e?.config).plano;
  await db.query(`UPDATE empresas SET config = jsonb_set(config, '{plano}', $2::jsonb) WHERE id = $1`, [empresaId, JSON.stringify({ ...atual, ...mudar(atual) })]);
}

export const faturasDaEmpresa = (empresaId: string) =>
  q<any>(pool, 'SELECT id, plano, valor, vencimento, status, provedor, link, pago_em FROM faturas WHERE empresa_id = $1 ORDER BY vencimento DESC, criado_em DESC LIMIT 24', [empresaId]);

const inserirFatura = (db: Db, f: { empresaId: string; plano: string; valor: number; vencimento: string; provedor: string; externoId?: string | null; link?: string | null }) =>
  q1<any>(db, `INSERT INTO faturas (empresa_id, plano, valor, vencimento, provedor, externo_id, link) VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (externo_id) DO UPDATE SET valor = EXCLUDED.valor, vencimento = EXCLUDED.vencimento, link = EXCLUDED.link RETURNING *`,
  [f.empresaId, f.plano, f.valor, f.vencimento, f.provedor, f.externoId ?? null, f.link ?? null]);

export async function escolherPlano(ctx: Ctx, id: string) {
  const p = PLANOS[id], atual = ctx.cfg.plano, modo = modoCobranca();
  const sit = situacaoPlano(ctx.cfg);
  // Quem está em teste ou em dia só paga quando o período atual acabar.
  const vencimento = sit === 'trial' ? maxIso(atual.trialAte, addDays(today(), 1)) : sit === 'ativo' && atual.proximaCobranca ? maxIso(atual.proximaCobranca, today()) : addDays(today(), 1);
  if (modo !== 'asaas') {
    return tx(async (c) => {
      await c.query(`UPDATE faturas SET status = 'cancelada' WHERE empresa_id = $1 AND status = 'aberta'`, [ctx.empresaId]);
      await gravarPlano(c, ctx.empresaId, () => ({ id }));
      return inserirFatura(c, { empresaId: ctx.empresaId, plano: id, valor: p.preco, vencimento, provedor: modo });
    });
  }
  let { clienteId, assinaturaId } = atual;
  if (!clienteId) {
    const doc = digitos(ctx.cfg.empresa.cnpj);
    if (![11, 14].includes(doc.length)) throw invalido('Preencha o CNPJ da empresa em Configurações → Empresa antes de assinar.');
    clienteId = (await asaas('POST', '/customers', { name: ctx.cfg.empresa.razao || ctx.autorNome, cpfCnpj: doc, email: ctx.cfg.empresa.email || ctx.email, externalReference: ctx.empresaId })).id;
    await gravarPlano(pool, ctx.empresaId, () => ({ clienteId }));
  }
  if (assinaturaId) await asaas('PUT', `/subscriptions/${assinaturaId}`, { value: p.preco, description: `Painel Gestor · plano ${p.nome}`, updatePendingPayments: true });
  else assinaturaId = (await asaas('POST', '/subscriptions', { customer: clienteId, billingType: 'UNDEFINED', value: p.preco, nextDueDate: vencimento, cycle: 'MONTHLY', description: `Painel Gestor · plano ${p.nome}`, externalReference: ctx.empresaId })).id;
  await gravarPlano(pool, ctx.empresaId, () => ({ id, assinaturaId }));
  const pend = ((await asaas('GET', `/subscriptions/${assinaturaId}/payments`)).data || []).find((x: any) => ['PENDING', 'OVERDUE'].includes(x.status));
  return pend ? inserirFatura(pool, { empresaId: ctx.empresaId, plano: id, valor: pend.value, vencimento: pend.dueDate, provedor: 'asaas', externoId: pend.id, link: pend.invoiceUrl }) : null;
}

/** Marca como paga e renova o acesso por mais um mês. Repetir não soma de novo. */
export async function confirmarFatura(c: Db, id: string, empresaId?: string) {
  const f = await q1<any>(c, `UPDATE faturas SET status = 'paga', pago_em = hoje() WHERE id = $1 AND status = 'aberta' AND ($2::uuid IS NULL OR empresa_id = $2) RETURNING *`, [id, empresaId ?? null]);
  if (!f) return null;
  await gravarPlano(c, f.empresaId, () => ({ id: f.plano, status: 'ativo', proximaCobranca: addMonths(maxIso(f.vencimento, today()), 1) }));
  return f;
}

export async function cancelarAssinatura(ctx: Ctx) {
  const { assinaturaId } = ctx.cfg.plano;
  if (assinaturaId && env.asaasKey) await asaas('DELETE', `/subscriptions/${assinaturaId}`);
  await tx(async (c) => {
    await c.query(`UPDATE faturas SET status = 'cancelada' WHERE empresa_id = $1 AND status = 'aberta'`, [ctx.empresaId]);
    await gravarPlano(c, ctx.empresaId, () => ({ assinaturaId: '' }));
  });
}

/** Sem Asaas, cria a fatura do mês seguinte cinco dias antes. Com Asaas, quem cria é ele. */
export async function gerarFaturas() {
  if (modoCobranca() === 'asaas') return 0;
  const es = await q<any>(pool, `SELECT e.id, e.config FROM empresas e WHERE e.config->'plano'->>'status' = 'ativo' AND COALESCE(e.config->'plano'->>'proximaCobranca','') <> ''
      AND (e.config->'plano'->>'proximaCobranca')::date <= hoje() + 5 AND NOT EXISTS (SELECT 1 FROM faturas f WHERE f.empresa_id = e.id AND f.vencimento >= (e.config->'plano'->>'proximaCobranca')::date)`);
  for (const e of es) {
    const p = mesclarConfig(e.config).plano;
    await inserirFatura(pool, { empresaId: e.id, plano: p.id, valor: (PLANOS[p.id] || PLANOS.pro).preco, vencimento: p.proximaCobranca, provedor: modoCobranca() });
  }
  return es.length;
}

/** Avisos do Asaas. O token configurado lá chega no cabeçalho asaas-access-token. */
export async function webhookAsaas(req: Request, res: Response) {
  const dado = Buffer.from(String(req.headers['asaas-access-token'] || '')), certo = Buffer.from(env.asaasWebhookToken);
  if (certo.length < 32 || dado.length !== certo.length || !timingSafeEqual(dado, certo)) return void res.status(401).end();
  const { event, payment: p } = req.body || {};
  if (!p?.id || !p.subscription) return void res.json({ ok: true });
  const e = await q1<any>(pool, `SELECT id, config FROM empresas WHERE config->'plano'->>'assinaturaId' = $1`, [p.subscription]);
  if (!e) return void res.json({ ok: true });
  await tx(async (c) => {
    const ja = await q1<any>(c, 'SELECT id FROM faturas WHERE externo_id = $1', [p.id]);
    const f = ja || (await inserirFatura(c, { empresaId: e.id, plano: mesclarConfig(e.config).plano.id, valor: p.value, vencimento: p.dueDate, provedor: 'asaas', externoId: p.id, link: p.invoiceUrl }));
    if (event === 'PAYMENT_RECEIVED' || event === 'PAYMENT_CONFIRMED') await confirmarFatura(c, f.id);
    else if (event === 'PAYMENT_DELETED') await c.query(`UPDATE faturas SET status = 'cancelada' WHERE id = $1 AND status = 'aberta'`, [f.id]);
    else if (event === 'PAYMENT_REFUNDED') {
      const est = await q1(c, `UPDATE faturas SET status = 'estornada' WHERE id = $1 AND status = 'paga' RETURNING id`, [f.id]);
      if (est) await gravarPlano(c, e.id, () => ({ status: 'vencido' }));
    }
  });
  res.json({ ok: true });
}

/* ---- visão do dono do sistema ---- */
export const assinantes = Router();
assinantes.use(autenticado, async (req, _res, next) => {
  const u = await q1<any>(pool, 'SELECT email FROM usuarios WHERE id = $1', [req.uid]);
  next(u && env.donos.includes(String(u.email).toLowerCase()) ? undefined : proibido());
});
assinantes.get('/', async (_req, res) => {
  const es = await q<any>(pool, `SELECT e.id, e.nome, e.config, e.criado_em, (SELECT count(*)::int FROM paineis p WHERE p.empresa_id = e.id AND p.excluido_em IS NULL) AS faces,
      (SELECT json_build_object('id', f.id, 'valor', f.valor, 'vencimento', f.vencimento) FROM faturas f WHERE f.empresa_id = e.id AND f.status = 'aberta' ORDER BY f.vencimento LIMIT 1) AS fatura FROM empresas e ORDER BY e.criado_em DESC LIMIT 500`);
  res.json(es.map((e) => { const cfg = mesclarConfig(e.config); return { id: e.id, nome: e.nome, faces: e.faces, desde: e.criadoEm, plano: cfg.plano.id, situacao: situacaoPlano(cfg), ate: situacaoPlano(cfg) === 'trial' ? cfg.plano.trialAte : cfg.plano.proximaCobranca, fatura: e.fatura }; }));
});
assinantes.post('/faturas/:id/pagar', async (req, res) => {
  const f = await tx((c) => confirmarFatura(c, String(req.params.id)));
  if (!f) throw invalido('Esta fatura não está em aberto.');
  res.json({ ok: true });
});
