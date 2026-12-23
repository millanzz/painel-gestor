// Regras de negócio compartilhadas pelas rotas: disponibilidade das faces,
// preços dos contratos, automações de campo e de comissão.
import type { PoolClient } from 'pg';
import {
  addDays, calcularContrato, criarCalendario, fdate, isoOf, round2, today, type ConfigEmpresa, type PainelPreco,
} from '@shared';
import { registrar } from './auditoria';
import type { Ctx } from './contexto';
import { inserir, q, q1, type Db } from './db';
import { invalido } from './http';

export const cal = (cfg: ConfigEmpresa) => criarCalendario(cfg.calendario);

/** Condição SQL: a reserva segura a face (confirmada ou opção dentro da validade). */
export const SQL_OCUPA = `(r.status = 'confirmado' OR (r.status = 'reservado' AND (r.validade IS NULL OR r.validade >= hoje())))`;

interface ReservaBase { id?: string | null; painelId: string; ini: string; fim: string; slots?: number; status?: string; contratoId?: string | null; campanha?: string }

/** Maior número de cotas usadas ao mesmo tempo dentro do período. */
export function usoMax(lista: { ini: string; fim: string; slots: number }[], ini: string, fim: string) {
  const pontos = new Set([ini]);
  for (const o of lista) if (o.ini >= ini && o.ini <= fim) pontos.add(o.ini);
  let m = 0;
  for (const d of pontos) {
    const s = lista.filter((o) => o.ini <= d && o.fim >= d).reduce((a, o) => a + (+o.slots || 1), 0);
    if (s > m) m = s;
  }
  return m;
}

/**
 * Reservas que impedem esta reserva de segurar a face. Trava a linha da face
 * (FOR UPDATE) para que duas pessoas não vendam o mesmo período ao mesmo tempo.
 */
export async function conflitos(c: Db, empresaId: string, r: ReservaBase, travar = true) {
  const p = await q1<any>(c, `SELECT id, codigo, tipo, slots, status FROM paineis WHERE id = $1 AND empresa_id = $2 ${travar ? 'FOR UPDATE' : ''}`, [r.painelId, empresaId]);
  if (!p) throw invalido('Face não encontrada.');
  const outras = await q<any>(c,
    `SELECT r.id, r.ini, r.fim, r.slots, r.status, r.campanha FROM reservas r
      WHERE r.empresa_id = $1 AND r.painel_id = $2 AND r.excluido_em IS NULL AND ${SQL_OCUPA}
        AND r.ini <= $4 AND r.fim >= $3 AND ($5::uuid IS NULL OR r.id <> $5)`,
    [empresaId, r.painelId, r.ini, r.fim, r.id || null]);
  if (p.tipo === 'led') {
    const usado = usoMax(outras, r.ini, r.fim);
    return { painel: p, lista: usado + (+(r.slots || 1)) > p.slots ? outras : [], usado };
  }
  return { painel: p, lista: outras, usado: outras.length ? 1 : 0 };
}

export async function atrasoCliente(c: Db, empresaId: string, clienteId: string) {
  const r = await q1<any>(c,
    `SELECT COALESCE(MAX(hoje() - l.vencimento), 0) AS dias, COALESCE(SUM(l.valor), 0) AS valor
       FROM lancamentos l JOIN contratos k ON k.id = l.contrato_id
      WHERE l.empresa_id = $1 AND l.tipo = 'receita' AND l.status = 'aberto' AND l.excluido_em IS NULL
        AND l.vencimento < hoje() AND (k.cliente_id = $2 OR k.agencia_id = $2)`,
    [empresaId, clienteId]);
  return { dias: Number(r?.dias || 0), valor: Number(r?.valor || 0) };
}

export async function clienteBloqueado(c: Db, ctx: Ctx, clienteId: string | null | undefined) {
  if (!clienteId) return false;
  return (await atrasoCliente(c, ctx.empresaId, clienteId)).dias >= (+ctx.cfg.bloqueioDias || 15);
}

/** Valida uma reserva antes de gravar. Lança erro com mensagem para a tela. */
export async function verificarReserva(c: PoolClient, ctx: Ctx, r: ReservaBase, nova: boolean) {
  if (r.fim < r.ini) throw invalido('A data final precisa ser igual ou posterior à inicial.');
  const segura = r.status === 'reservado' || r.status === 'confirmado';
  const { painel, lista } = await conflitos(c, ctx.empresaId, r);
  if (painel.status === 'inativo' && segura) throw invalido(`${painel.codigo} está fora de venda. Reative a face antes de reservar.`);
  if (painel.tipo === 'led' && (+(r.slots || 1)) > painel.slots) throw invalido(`Este LED tem ${painel.slots} cotas.`);
  if (segura && lista.length) {
    const o = lista[0];
    throw invalido(`${painel.codigo} já está ${o.status === 'confirmado' ? 'confirmada' : 'em opção'} para "${o.campanha || 'outra campanha'}" de ${fdate(o.ini)} a ${fdate(o.fim)}. Coloque na fila para ser avisado quando liberar.`);
  }
  if (segura && nova && ctx.perfil !== 'admin' && r.contratoId) {
    const k = await q1<any>(c, 'SELECT cliente_id FROM contratos WHERE id = $1 AND empresa_id = $2', [r.contratoId, ctx.empresaId]);
    if (k && (await clienteBloqueado(c, ctx, k.clienteId))) throw invalido('Cliente bloqueado por atraso nos pagamentos. Peça a um administrador.');
  }
  return painel;
}

/** Cria/ajusta as ordens de colagem e retirada quando uma reserva é confirmada (e as remove se deixar de valer). */
export async function sincronizarOS(c: PoolClient, ctx: Ctx, r: { id: string; painelId: string; contratoId: string | null; campanha: string; ini: string; fim: string; status: string; excluidoEm?: string | null }) {
  const p = await q1<any>(c, 'SELECT codigo, tipo FROM paineis WHERE id = $1', [r.painelId]);
  if (!p) return;
  const existentes = await q<any>(c, `SELECT * FROM ordens_servico WHERE reserva_id = $1 AND excluido_em IS NULL`, [r.id]);
  if (r.status === 'confirmado' && !r.excluidoEm) {
    const tipoIni = p.tipo === 'led' ? 'conteudo' : 'colagem';
    const ini = existentes.find((o) => o.tipo === tipoIni);
    if (!ini) {
      await inserir(c, 'ordens_servico', {
        empresaId: ctx.empresaId, painelId: r.painelId, reservaId: r.id, contratoId: r.contratoId, tipo: tipoIni,
        prazo: r.ini, responsavel: p.tipo === 'led' ? 'Equipe Mídia digital' : 'Equipe Colagem', automatica: true,
        descricao: `${tipoIni === 'conteudo' ? 'Subir arquivo de' : 'Colar'} "${r.campanha}" em ${p.codigo}.`,
      }, ['empresaId', 'painelId', 'reservaId', 'contratoId', 'tipo', 'prazo', 'responsavel', 'automatica', 'descricao']);
    } else if (ini.status !== 'concluida' && ini.prazo !== r.ini) {
      await c.query('UPDATE ordens_servico SET prazo = $2, atualizado_em = now() WHERE id = $1', [ini.id, r.ini]);
    }
    if (p.tipo !== 'led') {
      const prazo = addDays(r.fim, 1);
      const ret = existentes.find((o) => o.tipo === 'retirada');
      if (!ret) {
        await inserir(c, 'ordens_servico', {
          empresaId: ctx.empresaId, painelId: r.painelId, reservaId: r.id, contratoId: r.contratoId, tipo: 'retirada',
          prazo, responsavel: 'Equipe Colagem', automatica: true,
          descricao: `Retirar ou cobrir "${r.campanha}" em ${p.codigo}, se não houver campanha seguinte.`,
        }, ['empresaId', 'painelId', 'reservaId', 'contratoId', 'tipo', 'prazo', 'responsavel', 'automatica', 'descricao']);
      } else if (ret.status !== 'concluida' && ret.prazo !== prazo) {
        await c.query('UPDATE ordens_servico SET prazo = $2, atualizado_em = now() WHERE id = $1', [ret.id, prazo]);
      }
    }
  } else {
    await c.query(
      `UPDATE ordens_servico SET excluido_em = now(), excluido_por = 'automático'
        WHERE reserva_id = $1 AND status <> 'concluida' AND tipo IN ('colagem','retirada','conteudo') AND excluido_em IS NULL`,
      [r.id]);
  }
}

/** Próximo número sequencial do ano (CT-2026-018, PI-2026-010). Usa o maior existente, não a contagem. */
export async function proxNumero(c: Db, empresaId: string, prefixo: 'CT' | 'PI', coluna: 'numero' | 'pi_numero') {
  const y = new Date().getFullYear();
  const r = await q1<any>(c,
    `SELECT COALESCE(MAX(substring(${coluna} FROM '^${prefixo}-${y}-(\\d+)$')::int), 0) AS n FROM contratos WHERE empresa_id = $1`,
    [empresaId]);
  return `${prefixo}-${y}-${String(Number(r?.n || 0) + 1).padStart(3, '0')}`;
}

export async function reservasDoContrato(c: Db, empresaId: string, contratoId: string, incluirFila = false) {
  return q<any>(c,
    `SELECT r.*, p.codigo AS painel_codigo, p.tipo AS painel_tipo FROM reservas r JOIN paineis p ON p.id = r.painel_id
      WHERE r.empresa_id = $1 AND r.contrato_id = $2 AND r.excluido_em IS NULL
        AND r.status NOT IN ('cancelada','expirada') ${incluirFila ? '' : "AND r.status <> 'fila'"}
      ORDER BY r.ini, p.codigo`,
    [empresaId, contratoId]);
}

export async function mapaPrecos(c: Db, empresaId: string): Promise<Map<string, PainelPreco>> {
  const ps = await q<any>(c, 'SELECT id, tipo, valor_bi, slots, preco_modo, valor_mes FROM paineis WHERE empresa_id = $1', [empresaId]);
  return new Map(ps.map((p) => [p.id, p]));
}

/** Resumo de preço de um contrato a partir das reservas atuais. */
export async function resumoContrato(c: Db, ctx: Ctx, k: { id: string; valor: number; status?: string; agenciaId?: string | null; vendedorId?: string | null }) {
  // Num contrato ativo, faces ainda em opção são um aditivo pendente e não entram na conta.
  const rs = (await reservasDoContrato(c, ctx.empresaId, k.id)).filter((r) => k.status !== 'ativo' || r.status === 'confirmado');
  const precos = await mapaPrecos(c, ctx.empresaId);
  const ag = k.agenciaId ? await q1<any>(c, 'SELECT comissao FROM clientes WHERE id = $1', [k.agenciaId]) : null;
  return { reservas: rs, ...calcularContrato(ctx.cfg, k.valor, rs, precos, { comissaoAgenciaPct: ag ? +ag.comissao : 0, temVendedor: !!k.vendedorId }) };
}

/** Até quando uma opção segura a face. Proposta aceita ou aprovada segura até o PI (null). */
export async function validadeOpcao(c: Db, ctx: Ctx, contratoId: string | null | undefined): Promise<string | null> {
  const padrao = addDays(today(), +ctx.cfg.opcaoDias || 5);
  if (!contratoId) return padrao;
  const k = await q1<any>(c, 'SELECT status, validade_proposta, aceito_em FROM contratos WHERE id = $1 AND empresa_id = $2', [contratoId, ctx.empresaId]);
  if (!k) return padrao;
  if (['aprovacao', 'aprovada'].includes(k.status) || (k.status === 'proposta' && k.aceitoEm)) return null;
  if (k.status === 'proposta' && k.validadeProposta && k.validadeProposta >= today()) return k.validadeProposta;
  return padrao;
}

/** Iguala a validade das opções do contrato à situação dele (depois de aceite, aprovação ou mudança de prazo). */
export async function alinharOpcoes(c: Db, ctx: Ctx, contratoId: string) {
  await c.query(`UPDATE reservas SET validade = $2, atualizado_em = now() WHERE contrato_id = $1 AND status = 'reservado' AND (validade IS NULL OR validade >= hoje()) AND excluido_em IS NULL`,
    [contratoId, await validadeOpcao(c, ctx, contratoId)]);
}

/** Faces do contrato que perderam a opção: ele não pode avançar sem resolver isso. */
export async function opcoesVencidas(c: Db, contratoId: string) {
  return q<any>(c, `SELECT r.*, p.codigo AS painel_codigo FROM reservas r JOIN paineis p ON p.id = r.painel_id
     WHERE r.contrato_id = $1 AND r.excluido_em IS NULL AND (r.status = 'expirada' OR (r.status = 'reservado' AND r.validade < hoje())) ORDER BY p.codigo`, [contratoId]);
}

/** O cliente aceitou uma versão; se valor, faces ou produção mudam, ele precisa aceitar de novo. */
export async function anularAceite(c: Db, ctx: Ctx, contratoId: string | null | undefined, motivo: string) {
  if (!contratoId) return;
  const k = await q1<any>(c, `UPDATE contratos SET aceito_em = NULL, aceito_por = NULL, aceite = NULL, atualizado_em = now()
     WHERE id = $1 AND empresa_id = $2 AND aceito_em IS NOT NULL AND status IN ('proposta','aprovacao','aprovada') RETURNING id, numero, campanha`, [contratoId, ctx.empresaId]);
  if (!k) return;
  await registrar(c, ctx, 'anulou o aceite do cliente', 'contratos', k, { rotulo: `${k.numero} · ${motivo}`, contratoId: k.id });
  await alinharOpcoes(c, ctx, contratoId);
}

/** Total de produção (impressão, lona, instalação) cobrado à parte. */
export async function totalProducao(c: Db, contratoId: string) {
  const r = await q1<any>(c, `SELECT COALESCE(sum(round(quantidade * valor_unitario, 2)), 0) AS v, COALESCE(sum(round(quantidade * custo_unitario, 2)), 0) AS custo FROM contrato_itens WHERE contrato_id = $1 AND excluido_em IS NULL`, [contratoId]);
  return { valor: Number(r?.v || 0), custo: Number(r?.custo || 0) };
}

/** Material que a gráfica precisa entregar para as faces do contrato. */
export function materialNecessario(rs: { painelTipo: string }[]) {
  let folhas = 0, lonas = 0, digitais = 0;
  for (const r of rs) {
    if (r.painelTipo === 'outdoor') folhas += 32;
    else if (r.painelTipo === 'led') digitais += 1;
    else lonas += 1;
  }
  const a: string[] = [];
  if (folhas) a.push(`${folhas} folhas`);
  if (lonas) a.push(`${lonas} lona(s)`);
  if (digitais) a.push(`${digitais} arquivo(s) digital`);
  return a.join(' + ') || '—';
}

/** Garante o acompanhamento de arte/material do contrato. */
export async function garantirArte(c: PoolClient, ctx: Ctx, contratoId: string) {
  const ja = await q1(c, 'SELECT id FROM artes WHERE contrato_id = $1 AND excluido_em IS NULL', [contratoId]);
  if (ja) return;
  const rs = await reservasDoContrato(c, ctx.empresaId, contratoId);
  const ini = rs.reduce((m: string, r: any) => (r.ini < m ? r.ini : m), '9999-12-31');
  await inserir(c, 'artes', {
    empresaId: ctx.empresaId, contratoId, status: 'aguardando',
    prazo: rs.length ? addDays(ini, -(+ctx.cfg.artePrazoDias || 7)) : null,
    necessario: materialNecessario(rs),
  }, ['empresaId', 'contratoId', 'status', 'prazo', 'necessario']);
}

/** Ao receber uma parcela, lança a comissão do vendedor e a da agência. */
export async function aposBaixa(c: PoolClient, ctx: Ctx, f: { id: string; tipo: string; categoria?: string; contratoId: string | null; valor: number; descricao: string }) {
  if (f.tipo !== 'receita' || !f.contratoId || f.categoria === 'producao') return; // produção não gera comissão
  const k = await q1<any>(c, 'SELECT * FROM contratos WHERE id = $1 AND empresa_id = $2', [f.contratoId, ctx.empresaId]);
  if (!k) return;
  const ja = await q<any>(c, 'SELECT comissao_tipo FROM lancamentos WHERE comissao_de = $1 AND excluido_em IS NULL', [f.id]);
  const d = new Date();
  const vencimento = isoOf(new Date(d.getFullYear(), d.getMonth() + 1, 10)); // dia 10 do mês seguinte
  const campos = ['empresaId', 'tipo', 'categoria', 'descricao', 'contratoId', 'vencimento', 'valor', 'status', 'comissaoDe', 'comissaoTipo'];
  if (k.vendedorId && +ctx.cfg.comissaoVendedor > 0 && !ja.some((x) => x.comissaoTipo === 'vendedor')) {
    const m = await q1<any>(c, 'SELECT nome FROM membros WHERE id = $1', [k.vendedorId]);
    await inserir(c, 'lancamentos', {
      empresaId: ctx.empresaId, tipo: 'despesa', categoria: 'comissao', descricao: `Comissão ${m?.nome || 'vendedor'} · ${f.descricao}`,
      contratoId: k.id, vencimento, valor: round2((+f.valor * ctx.cfg.comissaoVendedor) / 100), status: 'aberto', comissaoDe: f.id, comissaoTipo: 'vendedor',
    }, campos);
  }
  if (ctx.cfg.repassarAgencia && k.agenciaId && !ja.some((x) => x.comissaoTipo === 'agencia')) {
    const ag = await q1<any>(c, 'SELECT nome, comissao FROM clientes WHERE id = $1', [k.agenciaId]);
    if (ag && +ag.comissao > 0) {
      await inserir(c, 'lancamentos', {
        empresaId: ctx.empresaId, tipo: 'despesa', categoria: 'comissao', descricao: `Comissão agência ${ag.nome} · ${f.descricao}`,
        contratoId: k.id, vencimento, valor: round2((+f.valor * ag.comissao) / 100), status: 'aberto', comissaoDe: f.id, comissaoTipo: 'agencia',
      }, campos);
    }
  }
}

/** Desfaz a comissão quando o pagamento da parcela é estornado. */
export async function aposEstorno(c: PoolClient, ctx: Ctx, f: { id: string }) {
  const cs = await q<any>(c, `SELECT id, status, descricao FROM lancamentos WHERE comissao_de = $1 AND empresa_id = $2 AND excluido_em IS NULL AND status <> 'cancelado'`, [f.id, ctx.empresaId]);
  const paga = cs.find((x) => x.status === 'pago');
  if (paga) throw invalido(`"${paga.descricao}" já foi paga. Reabra essa comissão antes de estornar a parcela.`);
  for (const x of cs) await c.query(`UPDATE lancamentos SET excluido_em = now(), excluido_por = 'estorno da parcela' WHERE id = $1`, [x.id]);
}

/** Atualiza a OS de colagem/retirada quando a equipe envia a foto da reserva. */
export async function concluirOSPelaFoto(c: PoolClient, reservaId: string | null, tipo: string, status: 'concluida' | 'conferencia') {
  if (!reservaId) return;
  const tipos = tipo === 'retirada' ? ['retirada'] : ['colagem', 'conteudo'];
  await c.query(
    `UPDATE ordens_servico SET status = $3, concluida_em = CASE WHEN $3 = 'concluida' THEN hoje() END, atualizado_em = now()
      WHERE reserva_id = $1 AND tipo = ANY($2) AND status <> 'concluida' AND excluido_em IS NULL`,
    [reservaId, tipos, status]);
}

/**
 * Rotinas diárias: libera opções vencidas e encerra contratos cuja última
 * face já saiu do ar. Roda na subida do servidor e a cada hora.
 */
export async function rotinas(c: Db) {
  const exp = await q<any>(c,
    `UPDATE reservas r SET status = 'expirada', expirada_em = hoje(), atualizado_em = now()
      WHERE r.status = 'reservado' AND r.validade < hoje() AND r.excluido_em IS NULL
      RETURNING r.id, r.empresa_id, r.contrato_id, r.campanha`);
  for (const r of exp) {
    await c.query(
      `INSERT INTO auditoria (empresa_id, autor_nome, perfil, acao, tabela, registro_id, rotulo, contrato_id)
       VALUES ($1, 'Sistema', 'admin', 'expirou', 'reservas', $2, $3, $4)`,
      [r.empresaId, r.id, `Opção vencida · ${r.campanha}`, r.contratoId]);
  }
  await c.query(
    `UPDATE contratos k SET status = 'encerrado', atualizado_em = now()
      WHERE k.status = 'ativo' AND k.excluido_em IS NULL
        AND EXISTS (SELECT 1 FROM reservas r WHERE r.contrato_id = k.id AND r.excluido_em IS NULL AND r.status = 'confirmado')
        AND NOT EXISTS (SELECT 1 FROM reservas r WHERE r.contrato_id = k.id AND r.excluido_em IS NULL AND r.status = 'confirmado' AND r.fim >= hoje())`);
  return exp.length;
}

export { registrar, today };
