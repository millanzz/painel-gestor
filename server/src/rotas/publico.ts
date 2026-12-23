// Proposta por link: o cliente vê as faces no mapa, as fotos e os valores e
// responde sem criar conta. Quem tem o link vê a proposta; o endereço é
// aleatório (192 bits) e pode ser desativado pela exibidora.
import { Router, type Response } from 'express';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { mesclarConfig, tabelaPeriodo, today } from '@shared';
import { registrar } from '../auditoria';
import type { Ctx } from '../contexto';
import { pool, q, q1, tx } from '../db';
import { alinharOpcoes, garantirArte, mapaPrecos, opcoesVencidas, reservasDoContrato, resumoContrato, totalProducao } from '../dominio';
import { env } from '../env';
import { ErroApi, invalido, naoEncontrado, validar, zTexto } from '../http';
import { enviarEmail, modelo } from '../integracoes/email';
import { limitar } from './auth';
import { entregarArquivo } from './campo';
import { documentoContrato } from './pdf';

export const publico = Router();
publico.use(limitar('publico', 400));
publico.use((_req, res, next) => { res.setHeader('X-Robots-Tag', 'noindex, nofollow'); res.setHeader('Referrer-Policy', 'no-referrer'); next(); });

async function carregar(token: string) {
  if (!/^[\w-]{20,64}$/.test(token)) throw naoEncontrado('Proposta');
  const k = await q1<any>(pool,
    `SELECT k.*, e.config, e.nome AS empresa_nome, c.nome AS cliente_nome, m.nome AS vendedor_nome, m.email AS vendedor_email FROM contratos k
       JOIN empresas e ON e.id = k.empresa_id JOIN clientes c ON c.id = k.cliente_id LEFT JOIN membros m ON m.id = k.vendedor_id
      WHERE k.link_token = $1 AND k.excluido_em IS NULL`, [token]);
  if (!k || k.status === 'cancelado') throw new ErroApi(404, 'Esta proposta não está mais disponível. Fale com a exibidora.');
  if (k.status === 'aprovacao') throw new ErroApi(409, 'Esta proposta está em revisão. Tente de novo mais tarde.');
  const ctx: Ctx = { usuarioId: '', usuarioNome: '', email: '', empresaId: k.empresaId, membroId: null as any, perfil: 'cliente', clienteId: k.clienteId, autorNome: 'Cliente (link)', cfg: mesclarConfig(k.config) };
  return { k, ctx };
}

/** O que falta para o cliente poder aceitar (null = pode). */
async function impedimento(db: any, k: any) {
  if (k.status === 'proposta' && !k.aceitoEm && k.validadeProposta && k.validadeProposta < today()) return 'O prazo desta proposta terminou. Fale com a exibidora para renovar.';
  if ((await opcoesVencidas(db, k.id)).length) return 'Alguma face desta proposta não está mais reservada. Fale com a exibidora para atualizar.';
  return null;
}

/** Registra o aceite com uma fotografia do que foi aceito, segura as faces e avisa o vendedor. */
export async function aceitarProposta(c: PoolClient, ctx: Ctx, contratoId: string, quem: { nome: string; documento: string; ip: string; via: 'link' | 'portal'; piAgencia?: string }) {
  const k = await q1<any>(c, 'SELECT * FROM contratos WHERE id = $1 AND empresa_id = $2 AND excluido_em IS NULL FOR UPDATE', [contratoId, ctx.empresaId]);
  if (!k || !['proposta', 'aprovada'].includes(k.status)) throw invalido('Esta proposta não está aguardando resposta.');
  if (k.aceitoEm) throw invalido('Esta proposta já foi aceita.');
  const nao = await impedimento(c, k);
  if (nao) throw invalido(nao);
  const rs = await reservasDoContrato(c, ctx.empresaId, k.id);
  if (!rs.length) throw invalido('Esta proposta está sem faces. Fale com a exibidora.');
  const producao = (await totalProducao(c, k.id)).valor;
  const aceite = { ...quem, quando: new Date().toISOString(), valor: k.valor, producao, condicoes: k.condicoes, faces: rs.map((r: any) => ({ codigo: r.painelCodigo, ini: r.ini, fim: r.fim, cotas: r.slots })) };
  await c.query(`UPDATE contratos SET aceito_em = now(), aceito_por = $2, aceite = $3, recusado_em = NULL, recusado_motivo = NULL,
      pi_agencia_numero = CASE WHEN $4 <> '' THEN $4 ELSE pi_agencia_numero END, atualizado_em = now() WHERE id = $1`, [k.id, quem.nome, JSON.stringify(aceite), quem.piAgencia || '']);
  await alinharOpcoes(c, ctx, k.id);
  await garantirArte(c, ctx, k.id);
  await registrar(c, { ...ctx, autorNome: quem.nome }, quem.via === 'link' ? 'aceitou a proposta pelo link' : 'aceitou a proposta pelo portal', 'contratos', k, { rotulo: `${k.numero} · ${k.campanha}`, contratoId: k.id });
  avisarVendedor(ctx, k, 'Proposta aceita', `${quem.nome} aceitou a proposta ${k.numero} (${k.campanha}). As faces ficam seguras até você emitir o PI.`);
}

function avisarVendedor(ctx: Ctx, k: any, titulo: string, texto: string) {
  setImmediate(async () => {
    try {
      const v = await q1<any>(pool, 'SELECT email FROM membros WHERE id = $1', [k.vendedorId]);
      const para = v?.email || ctx.cfg.empresa.email;
      if (para) await enviarEmail({ para, assunto: `${titulo} · ${k.numero}`, empresaId: ctx.empresaId, ...modelo(titulo, [texto], { texto: 'Abrir contrato', url: `${env.appUrl}/contratos/${k.id}` }) });
    } catch (e: any) { console.error('[proposta]', e.message); }
  });
}

publico.get('/propostas/:token', async (req, res) => {
  const { k, ctx } = await carregar(String(req.params.token));
  const rs = await q<any>(pool,
    `SELECT r.painel_id, r.ini, r.fim, r.slots, r.status, p.codigo, p.tipo, p.largura, p.altura, p.iluminado, p.sentido, e.endereco, e.bairro, e.cidade, e.uf, e.lat, e.lng,
            (SELECT json_agg(f.arquivo_id ORDER BY f.data DESC, f.criado_em DESC) FROM fotos_ponto f WHERE f.estrutura_id = e.id AND f.excluido_em IS NULL) AS fotos
       FROM reservas r JOIN paineis p ON p.id = r.painel_id LEFT JOIN estruturas e ON e.id = p.estrutura_id
      WHERE r.contrato_id = $1 AND r.excluido_em IS NULL AND r.status IN ('reservado','confirmado') ORDER BY r.ini, p.codigo`, [k.id]);
  const precos = await mapaPrecos(pool, k.empresaId);
  const rsm = await resumoContrato(pool, ctx, k);
  const itens = await q<any>(pool, 'SELECT id, tipo, descricao, quantidade, valor_unitario FROM contrato_itens WHERE contrato_id = $1 AND excluido_em IS NULL ORDER BY criado_em', [k.id]);
  const producao = (await totalProducao(pool, k.id)).valor;
  if (!k.linkVistoEm) await pool.query('UPDATE contratos SET link_visto_em = now() WHERE id = $1', [k.id]);
  const e = ctx.cfg.empresa;
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    empresa: { nome: e.razao || k.empresaNome, telefone: e.telefone, email: e.email, cidade: e.cidade, uf: e.uf, cnpj: e.cnpj }, vendedor: k.vendedorNome,
    numero: k.numero, campanha: k.campanha, cliente: k.clienteNome, validade: k.validadeProposta, condicoes: k.condicoes, status: k.status,
    aceite: k.aceitoEm ? { por: k.aceitoPor, em: k.aceitoEm } : null, recusadoEm: k.recusadoEm, temAgencia: !!k.agenciaId,
    impedimento: k.aceitoEm || !['proposta', 'aprovada'].includes(k.status) ? null : await impedimento(pool, k),
    faces: rs.map((r) => ({ ...r, tabela: precos.get(r.painelId) ? tabelaPeriodo(ctx.cfg, precos.get(r.painelId)!, r.ini, r.fim, r.slots) : 0 })),
    itens, tabela: rsm.tabela, desconto: rsm.desconto, valor: k.valor, producao, total: Math.round((k.valor + producao) * 100) / 100,
  });
});

publico.get('/propostas/:token/fotos/:id', async (req, res) => {
  const { k } = await carregar(String(req.params.token));
  const a = /^[0-9a-f-]{36}$/i.test(String(req.params.id)) && (await q1<any>(pool,
    `SELECT a.* FROM arquivos a JOIN fotos_ponto f ON f.arquivo_id = a.id AND f.excluido_em IS NULL JOIN paineis p ON p.estrutura_id = f.estrutura_id
       JOIN reservas r ON r.painel_id = p.id WHERE a.id = $1 AND r.contrato_id = $2 AND r.excluido_em IS NULL LIMIT 1`, [req.params.id, k.id]));
  if (!a) throw naoEncontrado('Foto');
  await entregarArquivo(req, res, a);
});

publico.get('/propostas/:token/pdf', async (req, res: Response) => {
  const { k, ctx } = await carregar(String(req.params.token));
  await documentoContrato(res, ctx, k.id, 'proposta');
});

publico.post('/propostas/:token/aceitar', limitar('aceitar', 20), async (req, res) => {
  const d = validar(z.object({ nome: z.string().trim().min(3, 'informe seu nome').max(120), documento: z.string().trim().min(5, 'informe CPF ou CNPJ').max(20), piAgencia: zTexto, concordo: z.literal(true) }), req.body);
  const { k, ctx } = await carregar(String(req.params.token));
  await tx((c) => aceitarProposta(c, ctx, k.id, { nome: d.nome, documento: d.documento, piAgencia: d.piAgencia, ip: req.ip || '', via: 'link' }));
  res.json({ ok: true });
});

publico.post('/propostas/:token/recusar', limitar('aceitar', 20), async (req, res) => {
  const { motivo } = validar(z.object({ motivo: zTexto }), req.body);
  const { k, ctx } = await carregar(String(req.params.token));
  if (k.status !== 'proposta' || k.aceitoEm) throw invalido('Esta proposta não está aguardando resposta.');
  await pool.query('UPDATE contratos SET recusado_em = now(), recusado_motivo = $2 WHERE id = $1', [k.id, motivo]);
  await registrar(pool, ctx, 'recusou a proposta pelo link', 'contratos', k, { rotulo: `${k.numero}${motivo ? ` · ${motivo}` : ''}`, contratoId: k.id });
  avisarVendedor(ctx, k, 'Proposta recusada', `O cliente recusou a proposta ${k.numero} (${k.campanha}).${motivo ? ` Motivo: ${motivo}` : ''}`);
  res.json({ ok: true });
});
