import { z } from 'zod';
import type { PoolClient } from 'pg';
import { ARTE_ST, today } from '@shared';
import { registrar } from '../auditoria';
import { editar, type Ctx } from '../contexto';
import { buscar, rotasCrud, type DefRecurso } from '../crud';
import { inserir, q, q1, tx, type Db } from '../db';
import { invalido, naoEncontrado, validar, zData, zTexto } from '../http';
import { guardarArquivo, uploadDocumento } from './campo';

export const defArtes: DefRecurso = {
  recurso: 'artes', rota: 'artes', tabela: 'artes', nome: 'Arte',
  schema: z.object({
    contratoId: z.string().uuid(), status: z.enum(ARTE_ST.map((a) => a[0]) as [string, ...string[]]).default('aguardando'),
    prazo: zData, necessario: zTexto, grafica: zTexto, previsao: zData, recebido: zTexto, recebidoEm: zData, obs: zTexto,
  }),
  select: `SELECT t.*, k.numero AS contrato_numero, k.campanha, k.status AS contrato_status, c.nome AS cliente_nome, per.ini, ar.mime AS arquivo_mime,
                  (SELECT json_agg(json_build_object('id', v.id, 'arquivoId', v.arquivo_id, 'nome', v.nome, 'origem', v.origem, 'enviadoPor', v.enviado_por, 'criadoEm', v.criado_em, 'mime', x.mime) ORDER BY v.criado_em DESC)
                     FROM arte_arquivos v JOIN arquivos x ON x.id = v.arquivo_id WHERE v.arte_id = t.id) AS versoes
             FROM artes t LEFT JOIN arquivos ar ON ar.id = t.arquivo_id JOIN contratos k ON k.id = t.contrato_id JOIN clientes c ON c.id = k.cliente_id
             LEFT JOIN LATERAL (SELECT min(r.ini) AS ini FROM reservas r WHERE r.contrato_id = k.id AND r.excluido_em IS NULL
                                  AND r.status IN ('reservado','confirmado')) per ON true`,
  extras: ['aguarda'],
  ordem: `t.status = 'recebido', per.ini NULLS LAST`,
  rotulo: (r) => `Arte ${r.contratoNumero || ''}`,
  contratoDe: (r) => r.contratoId,
  async antes(_c, _ctx, d, anterior) {
    if (d.status === 'recebido' && anterior?.status !== 'recebido' && !d.recebidoEm) d.recebidoEm = today();
    if (d.status && d.status !== anterior?.status && d.status !== 'aprovacao') d.aguarda = d.status === 'aguardando' ? 'cliente' : null;
  },
  filtro(req) {
    if (req.query.situacao === 'abertas') return ` AND t.status <> 'recebido' AND k.status IN ('proposta','aprovacao','aprovada','ativo')`;
    return '';
  },
};

/** Guarda uma nova versão da arte. Quem enviou espera a resposta do outro lado. */
export async function anexarArte(c: PoolClient, ctx: Ctx, arteId: string, f: Express.Multer.File, origem: 'cliente' | 'exibidora') {
  const a = await q1<any>(c, 'SELECT a.*, k.numero FROM artes a JOIN contratos k ON k.id = a.contrato_id WHERE a.id = $1 AND a.empresa_id = $2 AND a.excluido_em IS NULL', [arteId, ctx.empresaId]);
  if (!a) throw naoEncontrado('Arte');
  if (origem === 'cliente' && ['grafica', 'recebido'].includes(a.status)) throw invalido('A arte já está em produção. Fale com a exibidora para trocar.');
  const arq = await guardarArquivo(c, ctx.empresaId, f);
  await inserir(c, 'arte_arquivos', { empresaId: ctx.empresaId, arteId: a.id, arquivoId: arq.id, nome: f.originalname, origem, enviadoPor: ctx.autorNome }, ['empresaId', 'arteId', 'arquivoId', 'nome', 'origem', 'enviadoPor']);
  await c.query(
    `UPDATE artes SET arquivo_id = $2, nome_arquivo = $3, ajuste = '', aprovada_por = NULL, aprovada_em = NULL, atualizado_em = now(),
        aguarda = CASE WHEN status IN ('grafica','recebido') THEN NULL ELSE $4 END, status = CASE WHEN status IN ('grafica','recebido') THEN status ELSE 'aprovacao' END WHERE id = $1`,
    [a.id, arq.id, f.originalname, origem === 'cliente' ? 'exibidora' : 'cliente']);
  await registrar(c, ctx, 'anexou arte', 'artes', a, { rotulo: `Arte ${a.numero}${origem === 'cliente' ? ' (cliente)' : ''}`, contratoId: a.contratoId });
}

/** Aprova a versão atual ou pede ajuste. */
export async function responderArte(c: PoolClient, ctx: Ctx, arteId: string, lado: 'cliente' | 'exibidora', aprovar: boolean, comentario: string) {
  const a = await q1<any>(c, 'SELECT a.*, k.numero FROM artes a JOIN contratos k ON k.id = a.contrato_id WHERE a.id = $1 AND a.empresa_id = $2 AND a.excluido_em IS NULL FOR UPDATE OF a', [arteId, ctx.empresaId]);
  if (!a) throw naoEncontrado('Arte');
  if (a.status !== 'aprovacao' || !a.arquivoId || (a.aguarda && a.aguarda !== lado)) throw invalido('Esta arte não está esperando a sua resposta.');
  if (!aprovar && !comentario) throw invalido('Conte o que precisa mudar na arte.');
  if (aprovar) await c.query(`UPDATE artes SET status = 'aprovada', aguarda = NULL, ajuste = '', aprovada_por = $2, aprovada_em = now(), atualizado_em = now() WHERE id = $1`, [a.id, ctx.autorNome]);
  else await c.query(`UPDATE artes SET status = 'aguardando', aguarda = $2, ajuste = $3, atualizado_em = now() WHERE id = $1`, [a.id, lado === 'cliente' ? 'exibidora' : 'cliente', comentario]);
  await registrar(c, ctx, aprovar ? 'aprovou a arte' : 'pediu ajuste na arte', 'artes', a, { rotulo: `Arte ${a.numero}${comentario ? ` · ${comentario}` : ''}`, contratoId: a.contratoId });
}

export const versoesDaArte = (db: Db, arteId: string) =>
  q<any>(db, 'SELECT v.arquivo_id, v.nome, v.origem, v.enviado_por, v.criado_em, x.mime FROM arte_arquivos v JOIN arquivos x ON x.id = v.arquivo_id WHERE v.arte_id = $1 ORDER BY v.criado_em DESC', [arteId]);

export const rotasArtes = rotasCrud(defArtes, (r) => {
  /** Anexa uma versão da arte (imagem, PDF ou vídeo) para o cliente aprovar. */
  r.post('/:id/arquivo', editar('artes'), uploadDocumento.single('arquivo'), async (req, res) => {
    const ctx = req.ctx!;
    if (!req.file) throw invalido('Envie a arte em JPG, PNG, PDF ou vídeo MP4 (até 40 MB).');
    res.json(await tx(async (c) => {
      await anexarArte(c, ctx, String(req.params.id), req.file!, 'exibidora');
      return buscar(c, defArtes, ctx.empresaId, String(req.params.id));
    }));
  });
  /** Responde à arte que o cliente enviou pelo portal. */
  r.post('/:id/responder', editar('artes'), async (req, res) => {
    const ctx = req.ctx!;
    const d = validar(z.object({ aprovar: z.boolean(), comentario: zTexto }), req.body);
    res.json(await tx(async (c) => {
      await responderArte(c, ctx, String(req.params.id), 'exibidora', d.aprovar, d.comentario);
      return buscar(c, defArtes, ctx.empresaId, String(req.params.id));
    }));
  });
});
