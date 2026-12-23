// LED: exibições realizadas, lidas do relatório do player (CSV), comparadas
// com o que o contrato prometeu.
import { Router } from 'express';
import multer from 'multer';
import { addDays, daysIncl, decodificarTexto, minIso, today } from '@shared';
import { registrar } from '../auditoria';
import { editar } from '../contexto';
import { pool, q, tx, type Db } from '../db';
import { ErroApi } from '../http';
import { lerCsv } from './importacao';

export const exibicoes = Router();
const upload = multer({ limits: { fileSize: 10 * 1024 * 1024 } });
const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** Inserções por dia que uma cota garante, pelo loop e pelas horas ligadas da face. */
export const insercoesDia = (p: { horasDia: number | null; loopSeg: number | null }, cotas: number) =>
  p.horasDia && p.loopSeg ? Math.floor((p.horasDia * 3600) / p.loopSeg) * cotas : null;

/** Por face de LED do contrato: inserções previstas até ontem e as exibidas de fato. */
export async function resumoExibicoes(db: Db, empresaId: string, contratoId: string) {
  const rs = await q<any>(db,
    `SELECT r.painel_id, r.ini, r.fim, r.slots, p.codigo, p.horas_dia, p.loop_seg FROM reservas r JOIN paineis p ON p.id = r.painel_id
      WHERE r.empresa_id = $1 AND r.contrato_id = $2 AND r.status = 'confirmado' AND r.excluido_em IS NULL AND p.tipo = 'led' ORDER BY p.codigo`, [empresaId, contratoId]);
  if (!rs.length) return [];
  const ex = await q<any>(db, 'SELECT painel_id, sum(insercoes)::int AS n, count(*)::int AS dias, max(data) AS ate FROM exibicoes WHERE empresa_id = $1 AND contrato_id = $2 GROUP BY painel_id', [empresaId, contratoId]);
  const ontem = addDays(today(), -1);
  const por = new Map<string, any>();
  for (const r of rs) {
    const o = por.get(r.painelId) || { painelId: r.painelId, codigo: r.codigo, previstas: 0, semDados: false, exibidas: 0, dias: 0, ate: null };
    const dia = insercoesDia(r, r.slots);
    if (dia == null) o.semDados = true;
    else if (r.ini <= ontem) o.previstas += dia * daysIncl(r.ini, minIso(r.fim, ontem));
    por.set(r.painelId, o);
  }
  for (const e of ex) { const o = por.get(e.painelId); if (o) Object.assign(o, { exibidas: e.n, dias: e.dias, ate: e.ate }); }
  return [...por.values()].map((o) => ({ ...o, pct: o.previstas ? Math.round((o.exibidas / o.previstas) * 100) : null }));
}

const COLS: Record<string, string[]> = {
  data: ['data', 'dia', 'date', 'datahora', 'datetime'], face: ['face', 'painel', 'codigo', 'tela', 'player'],
  campanha: ['campanha', 'contrato', 'cliente', 'conteudo', 'midia', 'campaign'], n: ['exibicoes', 'insercoes', 'plays', 'quantidade', 'total'],
};

/**
 * Importa o relatório do player. Aceita uma linha por dia (com a quantidade)
 * ou uma linha por exibição (sem a coluna de quantidade, cada linha vale 1).
 * Reimportar o mesmo dia substitui o número, não soma.
 */
exibicoes.post('/importar', editar('comprovacoes'), upload.single('arquivo'), async (req, res) => {
  const ctx = req.ctx!;
  const L = lerCsv(req.file ? decodificarTexto(req.file.buffer) : String(req.body?.texto || ''));
  if (L.length < 2) throw new ErroApi(422, 'O relatório precisa de um cabeçalho e pelo menos uma linha.');
  const cab = L[0].map(norm);
  const col: Record<string, number> = {};
  for (const [k, nomes] of Object.entries(COLS)) col[k] = cab.findIndex((h) => nomes.includes(h));
  if (col.data < 0 || col.face < 0 || col.campanha < 0) throw new ErroApi(422, 'O relatório precisa das colunas Data, Face e Campanha (ou Contrato).');
  const rs = await q<any>(pool,
    `SELECT r.painel_id, r.contrato_id, r.ini, r.fim, p.codigo, k.numero, k.campanha FROM reservas r JOIN paineis p ON p.id = r.painel_id JOIN contratos k ON k.id = r.contrato_id
      WHERE r.empresa_id = $1 AND p.tipo = 'led' AND r.status = 'confirmado' AND r.excluido_em IS NULL`, [ctx.empresaId]);
  const soma = new Map<string, { painelId: string; contratoId: string; data: string; n: number }>();
  const erros: { linha: number; erro: string }[] = [];
  L.slice(1).forEach((l, i) => {
    const bruto = (l[col.data] || '').trim();
    const br = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(bruto);
    const data = br ? `${br[3]}-${br[2]}-${br[1]}` : /^\d{4}-\d{2}-\d{2}/.exec(bruto)?.[0];
    const n = col.n < 0 ? 1 : Number(String(l[col.n] || '').replace(/\./g, ''));
    const face = norm(l[col.face] || ''), camp = norm(l[col.campanha] || '');
    if (!data) return erros.push({ linha: i + 2, erro: 'data inválida' });
    if (!Number.isInteger(n) || n < 0) return erros.push({ linha: i + 2, erro: 'quantidade inválida' });
    if (data > today()) return erros.push({ linha: i + 2, erro: 'data no futuro' });
    const r = rs.find((x) => norm(x.codigo) === face && x.ini <= data && x.fim >= data && (norm(x.numero) === camp || norm(x.campanha) === camp));
    if (!r) return erros.push({ linha: i + 2, erro: `sem campanha "${l[col.campanha]}" no ar em ${l[col.face]} nesse dia` });
    const k = `${r.painelId}|${r.contratoId}|${data}`;
    const o = soma.get(k) || { painelId: r.painelId, contratoId: r.contratoId, data, n: 0 };
    o.n += n;
    soma.set(k, o);
  });
  if (req.query.simular !== '1' && soma.size) {
    await tx(async (c) => {
      for (const s of soma.values())
        await c.query(`INSERT INTO exibicoes (empresa_id, painel_id, contrato_id, data, insercoes) VALUES ($1,$2,$3,$4,$5)
                       ON CONFLICT (painel_id, contrato_id, data) DO UPDATE SET insercoes = EXCLUDED.insercoes`, [ctx.empresaId, s.painelId, s.contratoId, s.data, s.n]);
      await registrar(c, ctx, 'importou exibições', 'exibicoes', null, { rotulo: `${soma.size} dia(s) de LED` });
    });
  }
  res.json({ dias: soma.size, insercoes: [...soma.values()].reduce((a, s) => a + s.n, 0), erros: erros.slice(0, 50), nErros: erros.length });
});
