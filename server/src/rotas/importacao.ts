// Importação de planilhas (CSV) com prévia: faces, clientes, contratos em
// andamento (com as reservas) e parcelas. A prévia executa a importação de
// verdade e desfaz no final, então o que ela mostra é o que vai acontecer.
import { Router } from 'express';
import multer from 'multer';
import { criarCalendario, dataValida, decodificarTexto, numBR, round2, tabelaPeriodo, TIPOS_PAINEL, today } from '@shared';
import type { PoolClient } from 'pg';
import { registrar } from '../auditoria';
import { soAdmin, somenteLeitura, type Ctx } from '../contexto';
import { salvar } from '../crud';
import { inserir, q1, tx } from '../db';
import { garantirArte, mapaPrecos, proxNumero, resumoContrato, validadeOpcao } from '../dominio';
import { defReservas } from './reservas';
import { ErroApi } from '../http';
import { defClientes, defEstruturas, defPaineis } from './cadastros';

export const importacao = Router();
importacao.use(soAdmin);
const upload = multer({ limits: { fileSize: 5 * 1024 * 1024 } });

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

export function lerCsv(txt: string): string[][] {
  const linhas: string[][] = [];
  const sep = (txt.split(/\r?\n/)[0].match(/;/g) || []).length >= (txt.split(/\r?\n/)[0].match(/,/g) || []).length ? ';' : ',';
  let campo = '', linha: string[] = [], aspas = false;
  for (let i = 0; i < txt.length; i++) {
    const ch = txt[i];
    if (aspas) {
      if (ch === '"' && txt[i + 1] === '"') { campo += '"'; i++; } else if (ch === '"') aspas = false; else campo += ch;
    } else if (ch === '"') aspas = true;
    else if (ch === sep) { linha.push(campo.trim()); campo = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && txt[i + 1] === '\n') i++;
      linha.push(campo.trim()); campo = '';
      if (linha.some((x) => x)) linhas.push(linha);
      linha = [];
    } else campo += ch;
  }
  linha.push(campo.trim());
  if (linha.some((x) => x)) linhas.push(linha);
  return linhas;
}

const MAPAS: Record<string, Record<string, string[]>> = {
  clientes: {
    nome: ['nome', 'razaosocial', 'cliente', 'empresa'], tipo: ['tipo'], documento: ['cnpj', 'cpf', 'documento', 'cnpjcpf'],
    contato: ['contato', 'responsavel'], email: ['email'], telefone: ['telefone', 'celular', 'whatsapp', 'fone'],
    comissao: ['comissao', 'comissaopct'], cidade: ['cidade', 'municipio'],
  },
  paineis: {
    codigo: ['codigo', 'face', 'cod'], estrutura: ['estrutura', 'ponto', 'codigoestrutura'], endereco: ['endereco', 'logradouro', 'local'],
    bairro: ['bairro'], cidade: ['cidade', 'municipio'], uf: ['uf', 'estado'], lat: ['lat', 'latitude'], lng: ['lng', 'lon', 'longitude'],
    tipo: ['tipo', 'formato'], largura: ['largura'], altura: ['altura'], iluminado: ['iluminado', 'iluminacao'],
    valorBi: ['valorbi', 'preco', 'valor', 'precobi', 'valorbissemana', 'precobissemana'], valorMes: ['valormes', 'precomes', 'precomensal', 'valormensal', 'mensal'], sentido: ['sentido'], slots: ['cotas', 'slots'],
  },
  contratos: {
    contrato: ['contrato', 'numero', 'numerocontrato'], cliente: ['cliente', 'anunciante'], agencia: ['agencia'], campanha: ['campanha', 'produto'],
    face: ['face', 'painel', 'codigo'], ini: ['inicio', 'ini', 'de', 'datainicio'], fim: ['fim', 'ate', 'termino', 'datafim'],
    situacao: ['situacao', 'status'], cotas: ['cotas', 'slots'], valor: ['valor', 'valorface', 'preco'], pi: ['pi', 'pidaagencia', 'numeropi'],
  },
  parcelas: {
    contrato: ['contrato', 'numero', 'numerocontrato'], descricao: ['descricao', 'parcela'], vencimento: ['vencimento', 'data'], valor: ['valor'],
    pagoEm: ['pagoem', 'pagamento', 'datapagamento'], nota: ['nota', 'nf', 'notafiscal'],
  },
};
const OBRIG: Record<string, string[]> = { clientes: ['nome'], paineis: ['codigo'], contratos: ['cliente', 'campanha', 'face', 'ini', 'fim'], parcelas: ['contrato', 'vencimento', 'valor'] };

const tipoDe = (s: string) => {
  const n = norm(s);
  return TIPOS_PAINEL.find(([k, l]) => n === k || norm(l).startsWith(n) || n.includes(k))?.[0] || 'outdoor';
};

/** Latitude/longitude: aceita vírgula ou ponto como decimal e confere se cai no Brasil. */
function coordenada(s: string, min: number, max: number, nome: string) {
  if (!String(s || '').trim()) return null;
  const v = Number(String(s).trim().replace(',', '.'));
  if (!isFinite(v) || v < min || v > max) throw new Error(`${nome} inválida`);
  return v;
}
const dinheiro = (s: string, nome: string) => { const v = numBR(s); if (v != null && (isNaN(v) || v < 0)) throw new Error(`${nome} inválido`); return v; };
const data = (s: string, nome: string) => { const d = dataValida(s); if (!d) throw new Error(`${nome} inválido (use 31/12/2026)`); return d; };

interface Lote { contratos: Map<string, { id: string; valor: number; informado: boolean; confirmado: boolean }> }
type Linha = { linha: number; dados: Record<string, any>; erro: string; aviso: string };

async function importarCliente(c: PoolClient, ctx: Ctx, o: any) {
  if (!o.nome) throw new Error('sem nome');
  if (await q1(c, 'SELECT 1 FROM clientes WHERE empresa_id = $1 AND lower(nome) = lower($2) AND excluido_em IS NULL', [ctx.empresaId, o.nome])) throw new Error('cliente já cadastrado');
  o.tipo = norm(o.tipo || '').startsWith('ag') ? 'agencia' : 'anunciante';
  o.comissao = dinheiro(o.comissao, 'comissão') || 0;
  await salvar(defClientes, ctx, o, undefined, c);
  return '';
}

async function importarFace(c: PoolClient, ctx: Ctx, o: any) {
  if (!o.codigo) throw new Error('sem código');
  if (!o.endereco && !o.estrutura) throw new Error('sem endereço');
  if (await q1(c, 'SELECT 1 FROM paineis WHERE empresa_id = $1 AND lower(codigo) = lower($2) AND excluido_em IS NULL', [ctx.empresaId, o.codigo])) throw new Error('face já cadastrada');
  o.tipo = tipoDe(o.tipo || 'outdoor');
  o.valorBi = dinheiro(o.valorBi, 'preço') || 0;
  o.valorMes = dinheiro(o.valorMes, 'preço mensal');
  o.precoModo = o.valorMes ? 'mensal' : 'bissemana';
  o.largura = dinheiro(o.largura, 'largura'); o.altura = dinheiro(o.altura, 'altura');
  o.lat = coordenada(o.lat, -34, 6, 'latitude'); o.lng = coordenada(o.lng, -74, -28, 'longitude');
  o.iluminado = /^(s|sim|1|true|x)$/i.test(String(o.iluminado || '').trim());
  o.slots = o.tipo === 'led' ? Number(o.slots) || 6 : 1;
  const codEst = o.estrutura || `E-${o.codigo}`;
  let est = await q1<any>(c, 'SELECT id FROM estruturas WHERE empresa_id = $1 AND lower(codigo) = lower($2) AND excluido_em IS NULL', [ctx.empresaId, codEst]);
  if (!est) est = await salvar(defEstruturas, ctx, { codigo: codEst, endereco: o.endereco || codEst, bairro: o.bairro, cidade: o.cidade || '—', uf: o.uf, lat: o.lat, lng: o.lng }, undefined, c);
  await salvar(defPaineis, ctx, { ...o, estruturaId: est.id, status: 'ativo' }, undefined, c);
  return o.precoModo === 'bissemana' && !o.valorBi ? 'sem preço' : '';
}

/** Uma linha por face. Linhas com o mesmo número (ou mesmo cliente e campanha) formam um contrato. */
async function importarReserva(c: PoolClient, ctx: Ctx, o: any, lote: Lote) {
  for (const [k, n] of [['cliente', 'cliente'], ['campanha', 'campanha'], ['face', 'face']]) if (!o[k]) throw new Error(`sem ${n}`);
  o.ini = data(o.ini, 'início'); o.fim = data(o.fim, 'fim');
  if (o.fim < o.ini) throw new Error('o fim é antes do início');
  const valor = dinheiro(o.valor, 'valor');
  const opcao = /^(opc|res|prop)/.test(norm(o.situacao || ''));
  const avisos: string[] = [];
  const p = await q1<any>(c, 'SELECT id, tipo FROM paineis WHERE empresa_id = $1 AND lower(codigo) = lower($2) AND excluido_em IS NULL', [ctx.empresaId, o.face]);
  if (!p) throw new Error(`face ${o.face} não cadastrada`);
  const cliente = async (nome: string, tipo: string) => {
    const ja = await q1<any>(c, 'SELECT id FROM clientes WHERE empresa_id = $1 AND lower(nome) = lower($2) AND excluido_em IS NULL', [ctx.empresaId, nome]);
    if (ja) return ja.id;
    avisos.push(`${tipo === 'agencia' ? 'agência' : 'cliente'} será criado`);
    return (await salvar<any>(defClientes, ctx, { nome, tipo }, undefined, c)).id;
  };
  const chave = o.contrato ? `n:${norm(o.contrato)}` : `c:${norm(o.cliente)}|${norm(o.campanha)}`;
  let k = lote.contratos.get(chave);
  if (!k) {
    if (o.contrato && (await q1(c, 'SELECT 1 FROM contratos WHERE empresa_id = $1 AND numero = $2', [ctx.empresaId, o.contrato]))) throw new Error(`contrato ${o.contrato} já existe`);
    const novo = await inserir<any>(c, 'contratos', {
      empresaId: ctx.empresaId, numero: o.contrato || (await proxNumero(c, ctx.empresaId, 'CT', 'numero')), clienteId: await cliente(o.cliente, 'anunciante'),
      agenciaId: o.agencia ? await cliente(o.agencia, 'agencia') : null, campanha: o.campanha, data: o.ini < today() ? o.ini : today(), valor: 0,
      status: opcao ? 'proposta' : 'ativo', piAgenciaNumero: o.pi || '', obs: 'Importado de planilha.', ...(opcao ? { validadeProposta: null } : { piNumero: await proxNumero(c, ctx.empresaId, 'PI', 'pi_numero'), piData: today() }),
    }, ['empresaId', 'numero', 'clienteId', 'agenciaId', 'campanha', 'data', 'valor', 'status', 'piAgenciaNumero', 'obs', 'validadeProposta', 'piNumero', 'piData']);
    k = { id: novo.id, valor: 0, informado: false, confirmado: !opcao };
    lote.contratos.set(chave, k);
  } else if (k.confirmado === opcao) throw new Error('o mesmo contrato tem faces confirmadas e em opção; use contratos separados');
  const r = await salvar<any>(defReservas, { ...ctx, interno: true }, {
    painelId: p.id, contratoId: k.id, campanha: o.campanha, ini: o.ini, fim: o.fim, status: opcao ? 'reservado' : 'confirmado', slots: Number(o.cotas) || 1,
    ...(opcao ? { validade: await validadeOpcao(c, ctx, null) } : {}),
  }, undefined, c);
  if (!opcao) {
    // O que já está na rua não volta para o roteiro da equipe.
    await c.query(`UPDATE ordens_servico SET status = 'concluida', concluida_em = prazo, descricao = descricao || ' (já feito antes da importação)' WHERE reserva_id = $1 AND prazo <= hoje()`, [r.id]);
  }
  if (valor != null) k.informado = true;
  k.valor = round2(k.valor + (valor ?? tabelaPeriodo(ctx.cfg, (await mapaPrecos(c, ctx.empresaId)).get(p.id)!, o.ini, o.fim, Number(o.cotas) || 1)));
  if (valor == null) avisos.push('sem valor: usa a tabela');
  const C = criarCalendario(ctx.cfg.calendario);
  if (p.tipo === 'outdoor' && !C.biLabel(o.ini, o.fim)) avisos.push('datas fora da bissemana');
  return avisos.join('; ');
}

async function fecharContratos(c: PoolClient, ctx: Ctx, lote: Lote) {
  for (const k of lote.contratos.values()) {
    await c.query('UPDATE contratos SET valor = $2 WHERE id = $1', [k.id, k.valor]);
    const reg = await q1<any>(c, 'SELECT * FROM contratos WHERE id = $1', [k.id]);
    const rsm = await resumoContrato(c, ctx, reg);
    const fim = rsm.reservas.reduce((m: string, r: any) => (r.fim > m ? r.fim : m), '');
    await c.query('UPDATE contratos SET valor_tabela = $2, status = CASE WHEN $3 THEN $4 ELSE status END, validade_proposta = CASE WHEN status = \'proposta\' THEN $5::date ELSE NULL END WHERE id = $1',
      [k.id, rsm.tabela, k.confirmado && fim < today(), 'encerrado', await validadeOpcao(c, ctx, null)]);
    if (k.confirmado && fim >= today()) {
      await garantirArte(c, ctx, k.id);
      const ini = rsm.reservas.reduce((m: string, r: any) => (r.ini < m ? r.ini : m), '9999');
      if (ini <= today()) await c.query(`UPDATE artes SET status = 'recebido', recebido = 'Campanha já estava no ar na importação', recebido_em = hoje() WHERE contrato_id = $1`, [k.id]);
    }
    await registrar(c, ctx, 'importou', 'contratos', reg, { rotulo: `${reg.numero} · ${reg.campanha}`, contratoId: k.id });
  }
}

async function importarParcela(c: PoolClient, ctx: Ctx, o: any) {
  if (!o.contrato) throw new Error('sem contrato');
  const k = await q1<any>(c, 'SELECT id, numero FROM contratos WHERE empresa_id = $1 AND lower(numero) = lower($2) AND excluido_em IS NULL', [ctx.empresaId, o.contrato]);
  if (!k) throw new Error(`contrato ${o.contrato} não encontrado`);
  const venc = data(o.vencimento, 'vencimento'), valor = dinheiro(o.valor, 'valor');
  if (!valor) throw new Error('sem valor');
  const pago = o.pagoEm ? data(o.pagoEm, 'pagamento') : null;
  const descricao = `${k.numero} · ${o.descricao || 'parcela'}`;
  if (await q1(c, `SELECT 1 FROM lancamentos WHERE contrato_id = $1 AND vencimento = $2 AND valor = $3 AND descricao = $4 AND excluido_em IS NULL`, [k.id, venc, valor, descricao])) throw new Error('parcela já lançada');
  // Direto na tabela: pagamento antigo não deve gerar comissão de novo.
  await inserir(c, 'lancamentos', {
    empresaId: ctx.empresaId, tipo: 'receita', categoria: 'contrato', descricao, contratoId: k.id, vencimento: venc, valor, status: pago ? 'pago' : 'aberto', pagoEm: pago,
    nfStatus: o.nota ? 'emitida' : 'a_emitir', nfNumero: o.nota || null,
  }, ['empresaId', 'tipo', 'categoria', 'descricao', 'contratoId', 'vencimento', 'valor', 'status', 'pagoEm', 'nfStatus', 'nfNumero']);
  return '';
}

class Desfazer extends Error {}

importacao.post('/:tipo', upload.single('arquivo'), async (req, res) => {
  const ctx = req.ctx!;
  const tipo = String(req.params.tipo);
  const mapa = MAPAS[tipo];
  if (!mapa) throw new ErroApi(404, 'Tipo de importação desconhecido.');
  if (somenteLeitura(ctx)) throw new ErroApi(402, 'A assinatura venceu: o sistema está em modo leitura.');
  const L = lerCsv(req.file ? decodificarTexto(req.file.buffer) : String(req.body?.texto || '').replace(/^\uFEFF/, ''));
  if (L.length < 2) throw new ErroApi(422, 'A planilha precisa de um cabeçalho e pelo menos uma linha.');
  if (L.length > 5001) throw new ErroApi(422, 'Importe até 5.000 linhas por vez.');
  const cab = L[0].map(norm);
  const col: Record<string, number> = {};
  for (const [campo, nomes] of Object.entries(mapa)) { const i = cab.findIndex((h) => nomes.includes(h)); if (i >= 0) col[campo] = i; }
  const faltam = OBRIG[tipo].filter((x) => !(x in col));
  if (faltam.length) throw new ErroApi(422, `Não encontrei no cabeçalho: ${faltam.map((x) => ({ ini: 'início', codigo: 'código' } as any)[x] || x).join(', ')}.`);
  const simular = req.query.simular === '1';
  const linhas: Linha[] = L.slice(1).map((l, i) => ({ linha: i + 2, dados: Object.fromEntries(Object.entries(col).map(([campo, idx]) => [campo, l[idx] ?? ''])), erro: '', aviso: '' }));
  const lote: Lote = { contratos: new Map() };
  try {
    await tx(async (c) => {
      for (const x of linhas) {
        await c.query('SAVEPOINT linha');
        const antes = new Map([...lote.contratos].map(([k, v]) => [k, { ...v }]));
        try {
          x.aviso = tipo === 'clientes' ? await importarCliente(c, ctx, x.dados) : tipo === 'paineis' ? await importarFace(c, ctx, x.dados)
            : tipo === 'contratos' ? await importarReserva(c, ctx, x.dados, lote) : await importarParcela(c, ctx, x.dados);
          await c.query('RELEASE SAVEPOINT linha');
        } catch (e: any) {
          await c.query('ROLLBACK TO SAVEPOINT linha');
          lote.contratos = antes;
          x.erro = e.code ? 'dados inválidos' : e.message;
        }
      }
      if (tipo === 'contratos') await fecharContratos(c, ctx, lote);
      if (simular) throw new Desfazer();
    });
  } catch (e) { if (!(e instanceof Desfazer)) throw e; }
  const ok = linhas.filter((x) => !x.erro).length;
  if (simular) return res.json({ colunas: Object.keys(col), linhas, contratos: lote.contratos.size });
  res.json({ importados: ok, ignorados: linhas.length - ok, contratos: lote.contratos.size });
});
