// Cópia de segurança e restauração de uma empresa inteira, fotos incluídas.
import { randomUUID } from 'node:crypto';
import type { Response } from 'express';
import { mesclarConfig } from '@shared';
import { registrar } from './auditoria';
import type { Ctx } from './contexto';
import { camel, pool, q, q1, snake, tx } from './db';
import { invalido } from './http';
import { guardar, ler } from './integracoes/armazenamento';

/** Na ordem em que podem ser inseridas (quem é citado vem antes). */
const TABELAS = ['estruturas', 'paineis', 'clientes', 'membros', 'arquivos', 'contratos', 'contrato_itens', 'reservas', 'artes', 'arte_arquivos', 'recorrencias',
  'lancamentos', 'cobrancas', 'ordens_servico', 'comprovacoes', 'fotos_ponto', 'exibicoes', 'auditoria'];
/** Colunas que apontam para a própria tabela: entram depois. */
const PROPRIAS: Record<string, string> = { contratos: 'renovadoDe', lancamentos: 'comissaoDe' };
export const VERSAO_BACKUP = 2;

/** Escreve aos poucos, uma foto por vez, para não carregar tudo na memória. */
export async function gerarBackup(res: Response, empresaId: string, fotos: boolean) {
  const escrever = (s: string) => new Promise<void>((ok) => { if (res.write(s)) ok(); else res.once('drain', ok); });
  const e = await q1<any>(pool, 'SELECT id, nome, config FROM empresas WHERE id = $1', [empresaId]);
  await escrever(`{"versao":${VERSAO_BACKUP},"geradoEm":${JSON.stringify(new Date().toISOString())},"empresa":${JSON.stringify(e)}`);
  for (const t of TABELAS) {
    await escrever(`,"${t}":[`);
    if (t === 'arquivos') {
      const ids = fotos ? await q<any>(pool, 'SELECT id FROM arquivos WHERE empresa_id = $1', [empresaId]) : [];
      let n = 0;
      for (const { id } of ids) {
        const a = await q1<any>(pool, 'SELECT * FROM arquivos WHERE id = $1', [id]);
        const conteudo = await ler(a).catch(() => null); // arquivo que sumiu do disco não impede o backup
        const { dados: _d, chave: _c, armazenamento: _a, ...meta } = a;
        await escrever(`${n++ ? ',' : ''}${JSON.stringify({ ...meta, conteudo: conteudo ? Buffer.from(conteudo).toString('base64') : null })}`);
      }
    } else {
      const rows = await q<any>(pool, `SELECT * FROM ${t} WHERE empresa_id = $1`, [empresaId]);
      for (let i = 0; i < rows.length; i++) await escrever(`${i ? ',' : ''}${JSON.stringify(rows[i])}`);
    }
    await escrever(']');
  }
  await escrever('}');
  res.end();
}

/**
 * Recria os dados numa empresa vazia. Todos os ids são trocados, então dá para
 * restaurar mesmo que a empresa original ainda exista no mesmo banco. Usuários
 * voltam sem acesso: o administrador gera novos convites.
 */
export async function restaurarBackup(ctx: Ctx, texto: string) {
  let b: any;
  try { b = JSON.parse(texto); } catch { throw invalido('O arquivo não é um backup válido.'); }
  if (b?.versao !== VERSAO_BACKUP || !Array.isArray(b.contratos)) throw invalido('Este backup é de uma versão antiga ou não é do Painel Gestor.');
  const usada = await q1<any>(pool, `SELECT (SELECT count(*) FROM estruturas WHERE empresa_id = $1) + (SELECT count(*) FROM clientes WHERE empresa_id = $1) + (SELECT count(*) FROM contratos WHERE empresa_id = $1) + (SELECT count(*) FROM lancamentos WHERE empresa_id = $1) AS n`, [ctx.empresaId]);
  if (Number(usada.n)) throw invalido('A restauração só pode ser feita numa empresa vazia. Crie uma empresa nova e restaure nela.');

  const novo = new Map<string, string>();
  const eu = (b.membros || []).find((m: any) => String(m.email || '').toLowerCase() === ctx.email.toLowerCase());
  for (const t of TABELAS) for (const r of b[t] || []) if (typeof r.id === 'string') novo.set(r.id, randomUUID());
  if (eu) novo.set(eu.id, ctx.membroId);
  const arquivos = new Set((b.arquivos || []).filter((a: any) => a.conteudo).map((a: any) => a.id));
  const total: Record<string, number> = {};

  await tx(async (c) => {
    for (const t of TABELAS) {
      const cols = new Map((await q<any>(c, `SELECT column_name, data_type FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1`, [t])).map((x) => [camel(x.columnName), x.dataType]));
      for (const r of b[t] || []) {
        if (t === 'membros' && r === eu) continue;
        if (t === 'arquivos' && !r.conteudo) continue;
        // Backup sem fotos: registros que só existem pela foto ficam de fora.
        if ((t === 'comprovacoes' || t === 'fotos_ponto' || t === 'arte_arquivos') && !arquivos.has(r.arquivoId)) continue;
        const o: Record<string, any> = {};
        for (const [k, v] of Object.entries(r)) {
          if (!cols.has(k) || k === PROPRIAS[t]) continue;
          o[k] = typeof v === 'string' && novo.has(v) ? novo.get(v) : cols.get(k) === 'jsonb' && v != null ? JSON.stringify(v) : v;
        }
        o.empresaId = ctx.empresaId;
        if (t === 'membros') Object.assign(o, { usuarioId: null, convite: null, conviteExpira: null });
        if (t === 'contratos') { o.linkToken = null; if (!arquivos.has(r.piAgenciaArquivoId)) o.piAgenciaArquivoId = null; }
        if (t === 'artes' && !arquivos.has(r.arquivoId)) o.arquivoId = null;
        if (t === 'lancamentos') o.nfRef = null; // referência única no emissor de notas
        if (t === 'auditoria') delete o.id;
        if (t === 'arquivos') {
          const g = await guardar(ctx.empresaId, Buffer.from(r.conteudo, 'base64'), r.mime);
          Object.assign(o, { chave: g.chave, armazenamento: g.armazenamento, dados: g.dados });
        }
        const ks = Object.keys(o);
        await c.query(`INSERT INTO ${t} (${ks.map(snake).join(', ')}) VALUES (${ks.map((_, i) => `$${i + 1}`).join(', ')})`, ks.map((k) => o[k]));
        total[t] = (total[t] || 0) + 1;
      }
      const p = PROPRIAS[t];
      if (p) for (const r of b[t] || []) if (r[p] && novo.has(r[p])) await c.query(`UPDATE ${t} SET ${snake(p)} = $2 WHERE id = $1`, [novo.get(r.id), novo.get(r[p])]);
    }
    const cfg = mesclarConfig({ ...(b.empresa?.config || {}), plano: ctx.cfg.plano });
    await c.query('UPDATE empresas SET config = $2, nome = $3 WHERE id = $1', [ctx.empresaId, JSON.stringify(cfg), cfg.empresa.razao || b.empresa?.nome || 'Empresa']);
    await registrar(c, ctx, 'restaurou backup', 'empresas', null, { rotulo: `Backup de ${String(b.geradoEm).slice(0, 10)}` });
  });
  return { paineis: total.paineis || 0, clientes: total.clientes || 0, contratos: total.contratos || 0, arquivos: total.arquivos || 0 };
}
