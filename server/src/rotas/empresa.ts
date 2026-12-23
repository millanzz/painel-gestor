import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { mesclarConfig, PERFIS, PERFIS_LISTA, PLANOS, today, type Perfil } from '@shared';
import { env } from '../env';
import { enviarEmail, modelo } from '../integracoes/email';
import { gerarBackup, restaurarBackup } from '../backup';
import { cancelarAssinatura, escolherPlano, faturasDaEmpresa, confirmarFatura, modoCobranca } from '../assinatura';
import { registrar } from '../auditoria';
import { editar, situacaoPlano, soAdmin } from '../contexto';
import { rotasCrud, type DefRecurso } from '../crud';
import { pool, q, q1, tx } from '../db';
import { invalido, validar, zBool, zId, zTexto, zTextoObrig } from '../http';

export const empresa = Router();

async function uso(empresaId: string) {
  return q1<any>(pool,
    `SELECT (SELECT count(*) FROM paineis WHERE empresa_id = $1 AND excluido_em IS NULL)::int AS paineis,
            (SELECT count(*) FROM membros WHERE empresa_id = $1 AND perfil <> 'cliente' AND excluido_em IS NULL)::int AS usuarios`, [empresaId]);
}

empresa.get('/', async (req, res) => {
  const ctx = req.ctx!;
  const e = await q1<any>(pool, 'SELECT id, nome FROM empresas WHERE id = $1', [ctx.empresaId]);
  const cfg = ctx.perfil === 'cliente' ? { empresa: ctx.cfg.empresa } : ctx.cfg;
  res.json({ ...e, config: cfg, plano: { ...ctx.cfg.plano, ...(PLANOS[ctx.cfg.plano.id] || PLANOS.pro), situacao: situacaoPlano(ctx.cfg) }, uso: ctx.perfil === 'admin' ? await uso(ctx.empresaId) : null });
});

/** Atualiza parte das configurações (um ou mais blocos). */
empresa.patch('/config', soAdmin, editar('config'), async (req, res) => {
  const ctx = req.ctx!;
  const patch = validar(z.record(z.string(), z.any()), req.body);
  delete patch.plano; // plano só muda pela rota própria
  const novo = mesclarConfig({ ...ctx.cfg, ...patch });
  await tx(async (c) => {
    await c.query('UPDATE empresas SET config = $2 WHERE id = $1', [ctx.empresaId, JSON.stringify(novo)]);
    if (patch.empresa?.razao) await c.query('UPDATE empresas SET nome = $2 WHERE id = $1', [ctx.empresaId, patch.empresa.razao]);
    await registrar(c, ctx, 'alterou', 'config', null, { rotulo: `Configurações · ${Object.keys(patch).join(', ')}` });
  });
  res.json(novo);
});

/** Escolhe ou troca de plano. O acesso só é renovado quando a fatura é paga. */
empresa.post('/plano', soAdmin, async (req, res) => {
  const ctx = req.ctx!;
  const { id } = validar(z.object({ id: z.enum(Object.keys(PLANOS) as [string, ...string[]]) }), req.body);
  const u = await uso(ctx.empresaId);
  const p = PLANOS[id];
  if (u.paineis > p.paineis || u.usuarios > p.usuarios) throw invalido(`O plano ${p.nome} comporta ${p.paineis} faces e ${p.usuarios} usuários. Hoje vocês usam ${u.paineis} e ${u.usuarios}.`);
  const fatura = await escolherPlano(ctx, id);
  await registrar(pool, ctx, 'escolheu o plano', 'config', null, { rotulo: `Plano ${p.nome}` });
  res.json({ plano: id, fatura });
});

empresa.get('/faturas', soAdmin, async (req, res) => {
  res.json({ modo: modoCobranca(), faturas: await faturasDaEmpresa(req.ctx!.empresaId) });
});

/** Modo simulado: finge o pagamento, para demonstrar e testar o ciclo da assinatura. */
empresa.post('/faturas/:id/simular', soAdmin, async (req, res) => {
  if (modoCobranca() !== 'simulado') throw invalido('A simulação de pagamento está desligada.');
  const ok = await tx((c) => confirmarFatura(c, String(req.params.id), req.ctx!.empresaId));
  if (!ok) throw invalido('Esta fatura não está em aberto.');
  res.json({ ok: true });
});

empresa.post('/assinatura/cancelar', soAdmin, async (req, res) => {
  await cancelarAssinatura(req.ctx!);
  await registrar(pool, req.ctx!, 'cancelou a assinatura', 'config', null, { rotulo: 'Assinatura do Painel Gestor' });
  res.json({ ok: true });
});

/** Cópia de segurança de todos os dados da empresa, com as fotos e artes (?fotos=0 deixa de fora). */
empresa.get('/backup', soAdmin, async (req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="backup-painel-gestor-${today()}.json"`);
  await gerarBackup(res, req.ctx!.empresaId, req.query.fotos !== '0');
});

const uploadBackup = multer({ limits: { fileSize: 300 * 1024 * 1024 } });

/** Restaura um backup nesta empresa, que precisa estar vazia. */
empresa.post('/restaurar', soAdmin, uploadBackup.single('arquivo'), async (req, res) => {
  if (!req.file) throw invalido('Envie o arquivo de backup (.json).');
  res.json(await restaurarBackup(req.ctx!, req.file.buffer.toString('utf8')));
});

/* ---- usuários e convites ---- */
const LETRAS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sem I, O, 0 e 1, que se confundem
export const novoConvite = (nome: string) =>
  `${(nome || 'USR').normalize('NFD').replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase().padEnd(3, 'X')}-${[...randomBytes(12)].map((b) => LETRAS[b % 32]).join('').replace(/(.{4})(?=.)/g, '$1-')}`;
export const validadeConvite = () => new Date(Date.now() + 7 * 864e5);

export const defMembros: DefRecurso = {
  recurso: 'membros', rota: 'membros', tabela: 'membros', nome: 'Usuário',
  schema: z.object({
    nome: zTextoObrig, email: zTexto, perfil: z.enum(PERFIS_LISTA as [string, ...string[]]), clienteId: zId, ativo: zBool.default(true),
  }),
  select: `SELECT t.*, u.email AS email_conta, c.nome AS cliente_nome FROM membros t LEFT JOIN usuarios u ON u.id = t.usuario_id LEFT JOIN clientes c ON c.id = t.cliente_id`,
  ordem: `t.perfil = 'cliente', t.nome`,
  extras: ['convite', 'conviteExpira'],
  rotulo: (r) => r.nome,
  async antes(c, ctx, d, anterior) {
    const perfil = d.perfil ?? anterior?.perfil;
    if (perfil === 'cliente' && !(d.clienteId ?? anterior?.clienteId)) throw invalido('Escolha o cliente que este anunciante vai acompanhar.');
    if (perfil !== 'cliente' && d.perfil) d.clienteId = null;
    if (d.email) d.email = String(d.email).toLowerCase();
    if (perfil !== 'cliente' && (!anterior || anterior.perfil === 'cliente')) {
      const u = await uso(ctx.empresaId);
      const p = PLANOS[ctx.cfg.plano.id] || PLANOS.pro;
      if (u.usuarios + 1 > p.usuarios) throw invalido(`Seu plano ${p.nome} permite ${p.usuarios} usuários internos.`);
    }
    if (anterior && anterior.perfil === 'admin' && (perfil !== 'admin' || d.ativo === false)) {
      const n = await q1<any>(c, `SELECT count(*)::int AS n FROM membros WHERE empresa_id = $1 AND perfil = 'admin' AND ativo AND excluido_em IS NULL AND id <> $2`, [ctx.empresaId, anterior.id]);
      if (!n.n) throw invalido('A empresa precisa de pelo menos um administrador.');
    }
    if (!anterior) { d.convite = novoConvite(d.nome); d.conviteExpira = validadeConvite(); }
  },
  /** Convite novo com e-mail: manda o link de acesso (sem segurar a resposta). */
  async depois(_c, ctx, m, anterior) {
    if (anterior || !m.email || !m.convite) return;
    const url = `${env.appUrl}/entrar?convite=${m.convite}`;
    const quem = m.perfil === 'cliente' ? 'acompanhar suas campanhas, fotos e pagamentos' : `usar o sistema como ${PERFIS[m.perfil as Perfil].nome.toLowerCase()}`;
    const e = modelo(`Convite de ${ctx.cfg.empresa.razao || 'exibidora'}`, [`Olá, ${String(m.nome).split(' ')[0]}.`, `${ctx.autorNome} convidou você para ${quem} no Painel Gestor.`, `Seu código de convite é ${m.convite}. Ele vale por 7 dias.`], { texto: 'Criar meu acesso', url });
    setImmediate(() => { enviarEmail({ para: m.email, assunto: `Convite para o Painel Gestor · ${ctx.cfg.empresa.razao}`, empresaId: ctx.empresaId, ...e }); });
  },
  async aoExcluir(c, ctx, m) {
    if (m.perfil === 'admin') {
      const n = await q1<any>(c, `SELECT count(*)::int AS n FROM membros WHERE empresa_id = $1 AND perfil = 'admin' AND ativo AND excluido_em IS NULL`, [ctx.empresaId]);
      if (!n.n) throw invalido('A empresa precisa de pelo menos um administrador.');
    }
  },
};

export const rotasMembros = rotasCrud(defMembros, (r) => {
  r.post('/:id/convite', soAdmin, async (req, res) => {
    const ctx = req.ctx!;
    const m = await q1<any>(pool, 'SELECT * FROM membros WHERE id = $1 AND empresa_id = $2', [req.params.id, ctx.empresaId]);
    if (!m) throw invalido('Usuário não encontrado.');
    if (m.usuarioId) throw invalido('Este usuário já ativou o acesso.');
    const convite = novoConvite(m.nome);
    await pool.query('UPDATE membros SET convite = $2, convite_expira = $3 WHERE id = $1', [m.id, convite, validadeConvite()]);
    res.json({ convite });
  });
});

/** Lista enxuta de membros (para escolher vendedor/responsável). Disponível a todo perfil interno. */
empresa.get('/equipe', async (req, res) => {
  const ctx = req.ctx!;
  if (ctx.perfil === 'cliente') return res.json([]);
  res.json(await q(pool, `SELECT id, nome, perfil FROM membros WHERE empresa_id = $1 AND perfil <> 'cliente' AND ativo AND excluido_em IS NULL ORDER BY nome`, [ctx.empresaId]));
});
