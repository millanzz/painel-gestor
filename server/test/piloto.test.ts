// Falhas corrigidas e recursos criados para o piloto, contra um PostgreSQL real.
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';

process.env.ASAAS_WEBHOOK_TOKEN = 'token-de-teste-com-mais-de-32-caracteres-ok';
const { addDays, addMonths, tabelaPeriodo, today, numBR, dataValida, isoOf } = await import('@shared');
const { pool } = await import('../src/db');
const { env, conferirSegredo } = await import('../src/env');
const { criarApp } = await import('../src/index');
const { rotinas } = await import('../src/dominio');
const { SENHA_DEMO, seed } = await import('../src/seed');
const { _limparTentativas } = await import('../src/rotas/auth');
const { gerarFaturas } = await import('../src/assinatura');

let base = '', server: any;
class C {
  cookie = '';
  async r(m: string, u: string, b?: any, f?: FormData, h: Record<string, string> = {}) {
    const r = await fetch(base + u, { method: m, headers: { ...(b ? { 'content-type': 'application/json' } : {}), cookie: this.cookie, ...h }, body: f ?? (b ? JSON.stringify(b) : undefined) });
    const s = r.headers.get('set-cookie'); if (s) this.cookie = s.split(';')[0];
    const t = r.headers.get('content-type') || '';
    return { s: r.status, t, h: r.headers, d: (t.includes('json') ? await r.json() : await r.arrayBuffer()) as any };
  }
  get = (u: string) => this.r('GET', u);
  post = (u: string, b: any = {}) => this.r('POST', u, b);
  patch = (u: string, b: any) => this.r('PATCH', u, b);
  del = (u: string) => this.r('DELETE', u);
  form = (u: string, campos: Record<string, any>) => { const f = new FormData(); for (const [k, v] of Object.entries(campos)) Array.isArray(v) ? f.append(k, new Blob([v[0]], { type: v[2] }), v[1]) : f.append(k, v); return this.r('POST', u, undefined, f); };
}
const entrar = async (email: string, senha = SENHA_DEMO) => { const c = new C(); const r = await c.post('/api/auth/entrar', { email, senha }); assert.equal(r.s, 200, JSON.stringify(r.d)); return c; };
let n = 0;
const nova = async (empresa = 'Concorrente') => { const c = new C(); const email = `novo${Date.now()}${n++}@ex.com`; const r = await c.post('/api/auth/cadastro', { nome: 'Outro Dono', email, senha: 'senha-forte-9', empresa, aceiteTermos: true }); assert.equal(r.s, 201); return Object.assign(c, { email, sessao: r.d }); };
const ok = (r: any, s = 200) => { assert.equal(r.s, s, JSON.stringify(r.d)); return r.d; };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

let adm: C, ana: C, bruno: C, carlos: C, mar: C, ps: any[], cs: any[];
before(async () => {
  await seed();
  server = criarApp().listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  [adm, ana, bruno, carlos, mar] = await Promise.all(['admin@paineisabc.exemplo', 'ana@paineisabc.exemplo', 'bruno@paineisabc.exemplo', 'carlos@paineisabc.exemplo', 'marketing@rotasul.exemplo'].map((e) => entrar(e)));
  ps = (await adm.get('/api/paineis')).d; cs = (await adm.get('/api/clientes')).d;
});
after(async () => { server.close(); await pool.end(); });
const face = (c: string) => ps.find((p) => p.codigo === c);
const rota = () => cs.find((c) => c.nome.startsWith('Rota Sul'));
const completo = async (id: string) => ok(await adm.get(`/api/contratos/${id}/completo`));
const proposta = async (off: number, faces = ['P-003', 'P-004']) =>
  ok(await ana.post('/api/reservas/lote', { faces: faces.map((c) => ({ painelId: face(c).id })), ini: addDays(today(), off), fim: addDays(today(), off + 13), novo: { clienteId: rota().id, campanha: `Piloto ${off}` } }), 201).contratoId as string;
const ativo = async (off: number, faces?: string[]) => { const id = await proposta(off, faces); ok(await ana.post(`/api/contratos/${id}/aprovar`)); ok(await ana.post(`/api/contratos/${id}/emitir-pi`)); return id; };

describe('opção, aprovação e PI', () => {
  test('a opção segura a face pelo mesmo prazo da proposta e depois da aprovação não vence', async () => {
    const id = await proposta(400);
    let d = await completo(id);
    assert.equal(d.reservas[0].validade, d.contrato.validadeProposta);
    ok(await ana.patch(`/api/contratos/${id}`, { validadeProposta: addDays(today(), 12) }));
    d = await completo(id);
    assert.equal(d.reservas[0].validade, addDays(today(), 12), 'mudar o prazo da proposta muda o da opção');
    ok(await ana.post(`/api/contratos/${id}/aprovar`));
    assert.equal((await completo(id)).reservas[0].validade, null);
    await rotinas(pool);
    ok(await ana.post(`/api/contratos/${id}/emitir-pi`));
    assert.equal((await completo(id)).contrato.nFaces, 2);
  });
  test('opção vencida impede aprovar e emitir PI; reativar resolve', async () => {
    const id = await proposta(430);
    await pool.query('UPDATE reservas SET validade = hoje() - 1 WHERE contrato_id = $1', [id]);
    await pool.query('UPDATE contratos SET validade_proposta = hoje() - 1 WHERE id = $1', [id]);
    await rotinas(pool);
    const r = await ana.post(`/api/contratos/${id}/aprovar`);
    assert.equal(r.s, 422);
    // Uma das faces foi vendida nesse meio tempo
    const outro = await proposta(430, ['P-003']);
    const re = ok(await ana.post(`/api/contratos/${id}/reativar`));
    assert.deepEqual(re, { reativadas: ['P-004'], ocupadas: ['P-003'] });
    const d = await completo(id);
    assert.deepEqual(d.vencidas, ['P-003']);
    ok(await ana.del(`/api/reservas/${d.reservas.find((x: any) => x.painelCodigo === 'P-003').id}`), 204);
    ok(await ana.post(`/api/contratos/${id}/aprovar`));
    ok(await ana.post(`/api/contratos/${id}/emitir-pi`));
    ok(await adm.del(`/api/contratos/${outro}`), 204);
  });
  test('ninguém confirma face por fora do PI', async () => {
    const d = await completo(await proposta(460));
    for (const u of [ana, adm]) assert.equal((await u.patch(`/api/reservas/${d.reservas[0].id}`, { status: 'confirmado' })).s, 422);
    assert.equal((await ana.post('/api/reservas', { painelId: face('P-005').id, contratoId: d.contrato.id, ini: addDays(today(), 460), fim: addDays(today(), 473), status: 'confirmado' })).s, 422);
  });
  test('comercial não mexe em face confirmada, mas pode trocar', async () => {
    const id = await ativo(490);
    const r = (await completo(id)).reservas[0];
    assert.equal((await ana.patch(`/api/reservas/${r.id}`, { fim: addDays(r.fim, 30) })).s, 422);
    assert.equal((await ana.del(`/api/reservas/${r.id}`)).s, 422);
    const t = ok(await ana.post(`/api/reservas/${r.id}/trocar`, { painelId: face('P-005').id }));
    assert.equal(t.status, 'confirmado', 'a troca mantém a face confirmada');
  });
  test('face incluída na proposta soma ao valor e tirada diminui, com o mesmo desconto', async () => {
    const id = await proposta(520, ['P-003']);
    const a = await completo(id);
    ok(await ana.patch(`/api/contratos/${id}`, { valor: Math.round(a.calculo.tabela * 0.9 * 100) / 100 }));
    ok(await ana.post('/api/reservas/lote', { faces: [{ painelId: face('P-004').id }], ini: addDays(today(), 520), fim: addDays(today(), 533), contratoId: id }), 201);
    const b = await completo(id);
    assert.ok(Math.abs(b.calculo.desconto - 10) < 0.02 && b.calculo.tabela > a.calculo.tabela, JSON.stringify(b.calculo));
    ok(await ana.del(`/api/reservas/${b.reservas.find((x: any) => x.painelCodigo === 'P-004').id}`), 204);
    assert.ok(Math.abs((await completo(id)).contrato.valor - a.calculo.tabela * 0.9) < 0.02);
  });
  test('aditivo confirma a face nova e soma o valor do contrato ativo', async () => {
    const id = await ativo(550, ['P-003']);
    const a = await completo(id);
    ok(await ana.post('/api/reservas/lote', { faces: [{ painelId: face('P-004').id }], ini: addDays(today(), 550), fim: addDays(today(), 563), contratoId: id }), 201);
    const m = await completo(id);
    assert.equal(m.contrato.valor, a.contrato.valor);
    assert.equal(m.calculo.tabela, a.calculo.tabela, 'opção pendente não distorce o desconto');
    assert.equal(m.aditivo.faces, 1);
    assert.equal((await ana.post(`/api/contratos/${id}/aditivo`, { valor: m.aditivo.tabela * 0.5 })).s, 422, 'limite de desconto vale no aditivo');
    ok(await ana.post(`/api/contratos/${id}/aditivo`, { valor: m.aditivo.sugerido }));
    const d = await completo(id);
    assert.equal(d.contrato.valor, Math.round((a.contrato.valor + m.aditivo.sugerido) * 100) / 100);
    assert.ok(d.reservas.every((r: any) => r.status === 'confirmado'));
  });
  test('excluir proposta libera as faces; contrato ativo precisa ser cancelado', async () => {
    const id = await proposta(580, ['P-003']);
    ok(await adm.del(`/api/contratos/${id}`), 204);
    const outra = await ativo(580, ['P-003']);
    assert.equal((await adm.del(`/api/contratos/${outra}`)).s, 422);
  });
  test('editar um campo não zera os outros', async () => {
    const os = (await adm.get('/api/os')).d.find((o: any) => +o.custo > 0);
    ok(await adm.patch(`/api/os/${os.id}`, { responsavel: 'Outra equipe' }));
    const d = ok(await adm.get(`/api/os/${os.id}`));
    assert.equal(d.custo, os.custo); assert.equal(d.status, os.status);
  });
});

describe('segurança', () => {
  test('empresa não usa nem lê registros de outra', async () => {
    const x = await nova();
    assert.equal((await x.post('/api/contratos', { clienteId: rota().id, campanha: 'x' })).s, 404);
    assert.equal((await x.post('/api/lancamentos', { tipo: 'receita', categoria: 'contrato', descricao: 'x', vencimento: today(), valor: 1, contratoId: (await adm.get('/api/contratos')).d[0].id })).s, 404);
    assert.equal((await x.post('/api/reservas/lote', { faces: [{ painelId: face('P-003').id }], ini: today(), fim: today(), novo: { clienteId: rota().id, campanha: 'x' } })).s, 404);
    assert.equal((await x.post('/api/os', { painelId: face('P-003').id, tipo: 'vistoria' })).s, 404);
  });
  test('convite é longo, vence e tem limite de tentativas', async () => {
    const m = ok(await adm.post('/api/membros', { nome: 'Zeca', email: '', perfil: 'operacao' }), 201);
    assert.match(m.convite, /^ZEC(-[A-Z2-9]{4}){3}$/);
    await pool.query(`UPDATE membros SET convite_expira = now() - interval '1 minute' WHERE id = $1`, [m.id]);
    const x = await nova();
    assert.equal((await x.post('/api/auth/convite', { codigo: m.convite })).s, 404);
    env.producao = true; _limparTentativas();
    try {
      let bloq = 0;
      for (let i = 0; i < 30; i++) if ((await x.post('/api/auth/convite', { codigo: `XXX-${i}000` })).s === 429) bloq++;
      assert.equal(bloq, 20);
    } finally { env.producao = false; _limparTentativas(); }
  });
  test('trocar a senha derruba os outros aparelhos', async () => {
    const x = await nova();
    const outro = await entrar(x.email, 'senha-forte-9');
    ok(await x.post('/api/auth/senha', { atual: 'senha-forte-9', nova: 'senha-nova-99' }), 204);
    assert.equal((await outro.get('/api/inicio')).s, 401);
    assert.equal((await x.get('/api/inicio')).s, 200);
  });
  test('produção não sobe com segredo público ou curto', () => {
    for (const s of ['dev-segredo-troque', 'troque-este-segredo-em-producao', 'curto']) assert.throws(() => conferirSegredo(s, true));
    conferirSegredo('x'.repeat(32), true); conferirSegredo('dev-segredo-troque', false);
  });
});

describe('datas e preços', () => {
  test('o dia é o de Brasília no servidor e no banco', async () => {
    assert.equal(isoOf(new Date('2026-12-22T01:00:00Z')), '2026-12-21');
    assert.equal((await pool.query('SELECT hoje()::text AS d')).rows[0].d, today());
  });
  test('preço mensal: mês cheio, dias quebrados e temporada', () => {
    const cfg = { sazonal: [] }, p = { tipo: 'frontlight', valorBi: 0, precoModo: 'mensal', valorMes: 3000 };
    assert.equal(tabelaPeriodo(cfg, p, '2027-02-01', '2027-02-28'), 3000);
    assert.equal(tabelaPeriodo(cfg, p, '2027-03-10', '2027-06-09'), 9000);
    assert.equal(tabelaPeriodo(cfg, p, '2027-03-10', '2027-04-24'), 4500);
    assert.equal(tabelaPeriodo(cfg, { ...p, tipo: 'led' }, '2027-03-01', '2027-03-31', 2), 6000);
    assert.equal(tabelaPeriodo({ sazonal: [{ nome: '', mesIni: 12, mesFim: 12, pct: 20 }] }, p, '2026-12-01', '2026-12-31'), 3600);
    assert.equal(addMonths('2027-01-31', 1), '2027-02-28');
  });
  test('cadastro da face por mês', async () => {
    const e = (await adm.get('/api/estruturas')).d[0];
    const novaFace = { codigo: 'P-MES', estruturaId: e.id, tipo: 'frontlight', precoModo: 'mensal' };
    assert.equal((await adm.post('/api/paineis', novaFace)).s, 422);
    const f = ok(await adm.post('/api/paineis', { ...novaFace, valorMes: 3000 }), 201);
    assert.equal(f.valorBi, 1400);
    ok(await adm.post('/api/paineis/reajuste', { ids: [f.id], pct: 10, arredondar: 10 }));
    assert.equal(ok(await adm.get(`/api/paineis/${f.id}`)).valorMes, 3300);
  });
});

describe('financeiro', () => {
  test('estorno desfaz a comissão; comissão já paga trava o estorno', async () => {
    const id = await ativo(610, ['P-003']);
    ok(await bruno.post(`/api/contratos/${id}/parcelas`, { valor: 1000, n: 2, primeiro: today(), intervalo: 'mensal' }), 201);
    const L = async () => ok(await bruno.get(`/api/lancamentos?contrato=${id}`)) as any[];
    const [a] = (await L()).filter((x) => x.categoria === 'contrato');
    ok(await bruno.post(`/api/lancamentos/${a.id}/baixar`, { data: today() }));
    let com = (await L()).filter((x) => x.categoria === 'comissao');
    assert.equal(com.length, 1);
    ok(await bruno.patch(`/api/lancamentos/${a.id}`, { status: 'aberto' }));
    assert.equal((await L()).filter((x) => x.categoria === 'comissao').length, 0);
    ok(await bruno.post(`/api/lancamentos/${a.id}/baixar`, { data: today() }));
    com = (await L()).filter((x) => x.categoria === 'comissao');
    ok(await bruno.post(`/api/lancamentos/${com[0].id}/baixar`, { data: today() }));
    assert.equal((await bruno.patch(`/api/lancamentos/${a.id}`, { status: 'aberto' })).s, 422);
  });
  test('produção é cobrada à parte e não gera comissão', async () => {
    const id = await ativo(640, ['P-003']);
    const antes = (await completo(id)).contrato.valor;
    ok(await ana.post('/api/contrato-itens', { contratoId: id, tipo: 'lona', descricao: 'Lona 9×3', quantidade: 2, valorUnitario: 450.5, custoUnitario: 300 }), 201);
    const d = await completo(id);
    assert.equal(d.contrato.valor, antes); assert.equal(d.contrato.producao, 901); assert.equal(d.producao.custo, 600);
    ok(await bruno.post(`/api/contratos/${id}/parcelas`, { valor: 901, n: 1, primeiro: today(), intervalo: 'mensal', categoria: 'producao' }), 201);
    const l = ok(await bruno.get(`/api/lancamentos?contrato=${id}`))[0];
    assert.equal(l.categoria, 'producao');
    ok(await bruno.post(`/api/lancamentos/${l.id}/baixar`, { data: today() }));
    assert.equal(ok(await bruno.get(`/api/lancamentos?contrato=${id}`)).length, 1);
  });
});

describe('campo', () => {
  const novaOS = async (off: number) => { const id = await ativo(off, ['P-003']); return (await adm.get('/api/os')).d.find((o: any) => o.contratoId === id && o.tipo === 'colagem'); };
  const enviar = (os: any, extra: Record<string, string> = {}) => carlos.form('/api/campo/fotos', { arquivo: [PNG, 'f.png', 'image/png'], painelId: os.painelId, osId: os.id, ...extra });
  test('localização do navegador confere o ponto e a mesma foto não entra duas vezes', async () => {
    const os = await novaOS(670);
    assert.equal((await carlos.patch(`/api/os/${os.id}`, { status: 'concluida' })).s, 422, 'sem foto não conclui');
    const envio = { envioId: crypto.randomUUID(), lat: String(os.lat + 0.0005), lng: String(os.lng), precisao: '12', capturadaEm: new Date(Date.now() - 864e5).toISOString() };
    const f = ok(await enviar(os, envio), 201);
    assert.equal(f.verificacao, 'ok'); assert.equal(f.situacao, 'aprovada'); assert.equal(f.data, addDays(today(), -1), 'vale a data em que foi tirada');
    const de2 = ok(await enviar(os, envio), 201);
    assert.equal(de2.id, f.id); assert.ok(de2.repetida);
    assert.equal(ok(await carlos.get(`/api/os/${os.id}`)).status, 'concluida');
  });
  test('foto fora do local espera conferência; recusada devolve o serviço com o motivo', async () => {
    const os = await novaOS(700);
    const f = ok(await enviar(os, { lat: '-23.0', lng: '-46.0' }), 201);
    assert.equal(f.verificacao, 'longe');
    assert.equal(ok(await carlos.get(`/api/os/${os.id}`)).status, 'conferencia');
    assert.equal((await carlos.post(`/api/campo/fotos/${f.id}/conferir`, { aprovar: true })).s, 403, 'quem tirou não confere');
    assert.ok(!(await mar.get('/api/portal')).d.fotos.some((x: any) => x.id === f.id), 'cliente não vê foto pendente');
    assert.equal((await mar.get(`/api/arquivos/${f.arquivoId}`)).s, 403);
    ok(await ana.post(`/api/campo/fotos/${f.id}/conferir`, { aprovar: false, motivo: 'Painel errado' }));
    const o = ok(await carlos.get(`/api/os/${os.id}`));
    assert.equal(o.status, 'aberta'); assert.equal(o.fotoRecusada, 'Painel errado');
    const g = ok(await enviar(os), 201);
    ok(await ana.post(`/api/campo/fotos/${g.id}/conferir`, { aprovar: true }));
    assert.equal(ok(await carlos.get(`/api/os/${os.id}`)).status, 'concluida');
    assert.ok((await mar.get('/api/portal')).d.fotos.some((x: any) => x.id === g.id));
  });
  test('arquivo que não é o que diz ser é recusado', async () => {
    const os = await novaOS(730);
    assert.equal((await carlos.form('/api/campo/fotos', { arquivo: [Buffer.from('<script>alert(1)</script>'), 'x.png', 'image/png'], painelId: os.painelId })).s, 422);
  });
});

describe('proposta por link', () => {
  const pub = new C();
  test('mostra a proposta, aceita com registro e segura as faces', async () => {
    const id = await proposta(760);
    ok(await ana.post('/api/contrato-itens', { contratoId: id, tipo: 'impressao', quantidade: 1, valorUnitario: 480 }), 201);
    const { url } = ok(await ana.post(`/api/contratos/${id}/link`));
    const tk = url.split('/').pop();
    assert.ok(tk.length >= 32);
    const p = ok(await pub.get(`/api/publico/propostas/${tk}`));
    assert.equal(p.faces.length, 2); assert.ok(p.faces[0].lat); assert.equal(p.total, Math.round((p.valor + 480) * 100) / 100);
    assert.ok(!JSON.stringify(p).match(/custo|comiss|empresaId|telefone":"\(11\) 94321/i), 'não vaza custo, comissão nem contato do cliente');
    const foto = await pub.get(`/api/publico/propostas/${tk}/fotos/${p.faces[0].fotos[0]}`);
    assert.equal(foto.s, 200);
    const outra = (await adm.get('/api/campo/fotos')).d[0].arquivoId;
    assert.equal((await pub.get(`/api/publico/propostas/${tk}/fotos/${outra}`)).s, 404);
    assert.equal((await pub.get(`/api/publico/propostas/${tk}/pdf`)).t, 'application/pdf');
    assert.equal((await pub.post(`/api/publico/propostas/${tk}/aceitar`, { nome: 'Marina', documento: '', concordo: true })).s, 422);
    ok(await pub.post(`/api/publico/propostas/${tk}/aceitar`, { nome: 'Marina Duarte', documento: '123.456.789-00', piAgencia: 'PI-77', concordo: true }));
    assert.equal((await pub.post(`/api/publico/propostas/${tk}/aceitar`, { nome: 'Marina Duarte', documento: '123.456.789-00', concordo: true })).s, 422);
    const d = await completo(id);
    assert.equal(d.contrato.aceite.faces.length, 2); assert.equal(d.contrato.aceite.producao, 480); assert.equal(d.contrato.piAgenciaNumero, 'PI-77');
    assert.equal(d.reservas[0].validade, null); assert.ok(d.arte);
    assert.ok((await ana.get('/api/inicio')).d.acoes.some((a: any) => a.tag === 'Aceita'));
    // Mudou o valor depois do aceite: precisa aceitar de novo
    ok(await ana.patch(`/api/contratos/${id}`, { valor: d.contrato.valor - 10 }));
    const e = await completo(id);
    assert.equal(e.contrato.aceitoEm, null); assert.ok(e.reservas[0].validade);
    ok(await ana.del(`/api/contratos/${id}/link`), 204);
    assert.equal((await pub.get(`/api/publico/propostas/${tk}`)).s, 404);
  });
  test('proposta vencida não pode ser aceita; recusa registra o motivo', async () => {
    const id = await proposta(790);
    const tk = ok(await ana.post(`/api/contratos/${id}/link`)).url.split('/').pop();
    ok(await pub.post(`/api/publico/propostas/${tk}/recusar`, { motivo: 'Sem verba' }));
    assert.equal((await completo(id)).contrato.recusadoMotivo, 'Sem verba');
    await pool.query('UPDATE contratos SET validade_proposta = hoje() - 1 WHERE id = $1', [id]);
    assert.match(ok(await pub.get(`/api/publico/propostas/${tk}`)).impedimento, /prazo/);
    assert.equal((await pub.post(`/api/publico/propostas/${tk}/aceitar`, { nome: 'Fulano', documento: '12345678900', concordo: true })).s, 422);
    for (const x of ['abc', 'x'.repeat(32), "' OR 1=1--"]) assert.equal((await pub.get(`/api/publico/propostas/${encodeURIComponent(x)}`)).s, 404);
  });
  test('PI da agência com documento', async () => {
    const id = await proposta(820);
    ok(await ana.form(`/api/contratos/${id}/pi-agencia`, { numero: 'AG-1234', data: today(), arquivo: [Buffer.from('%PDF-1.4 teste teste'), 'pi.pdf', 'application/pdf'] }));
    const k = (await completo(id)).contrato;
    assert.equal(k.piAgenciaNumero, 'AG-1234'); assert.ok(k.piAgenciaArquivoId);
  });
});

describe('arte pelo portal', () => {
  test('cliente envia, equipe pede ajuste, cliente reenvia, equipe aprova; e o caminho inverso', async () => {
    const id = await ativo(850, ['P-003']);
    const arte = async () => (await mar.get('/api/portal')).d.artes.find((a: any) => a.contratoId === id);
    const a = await arte();
    const pdf = [Buffer.from('%PDF-1.4 arte da campanha'), 'arte.pdf', 'application/pdf'];
    ok(await mar.form(`/api/portal/artes/${a.id}/arquivo`, { arquivo: pdf }));
    assert.equal((await arte()).aguarda, 'exibidora');
    assert.equal((await mar.post(`/api/portal/artes/${a.id}/responder`, { aprovar: true })).s, 422, 'cliente não aprova pela exibidora');
    ok(await ana.post(`/api/artes/${a.id}/responder`, { aprovar: false, comentario: 'Falta sangria' }));
    assert.equal((await arte()).ajuste, 'Falta sangria');
    ok(await ana.form(`/api/artes/${a.id}/arquivo`, { arquivo: pdf }));
    ok(await mar.post(`/api/portal/artes/${a.id}/responder`, { aprovar: true }));
    const f = await arte();
    assert.equal(f.status, 'aprovada'); assert.equal(f.aprovadaPor, 'Marina Duarte');
    assert.equal((await mar.get(`/api/arquivos/${f.arquivoId}`)).t, 'application/pdf');
    assert.equal(ok(await ana.get(`/api/artes/${a.id}`)).versoes.length, 2);
    const alheia = (await adm.get('/api/artes')).d.find((x: any) => x.campanha === 'Aniversário Bom Preço');
    assert.equal((await mar.form(`/api/portal/artes/${alheia.id}/arquivo`, { arquivo: pdf })).s, 404);
  });
  test('vídeo toca por partes', async () => {
    const id = await ativo(880, ['P-008']);
    const a = (await ana.get('/api/artes')).d.find((x: any) => x.contratoId === id);
    const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypmp42'), Buffer.alloc(200, 7)]);
    const r = ok(await ana.form(`/api/artes/${a.id}/arquivo`, { arquivo: [mp4, 'v.mp4', 'video/mp4'] }));
    const p = await ana.r('GET', `/api/arquivos/${r.arquivoId}`, undefined, undefined, { range: 'bytes=0-9' });
    assert.equal(p.s, 206); assert.equal(p.h.get('content-range'), `bytes 0-9/${mp4.length}`); assert.equal(p.d.byteLength, 10);
  });
});

describe('importação', () => {
  test('números e datas à brasileira', () => {
    assert.deepEqual(['R$ 1.800,00', '1800.50', '1.800', '', '12'].map(numBR), [1800, 1800.5, 1800, null, 12]);
    assert.deepEqual(['31/12/2026', '1/2/27', '2027-02-30', 'x'].map(dataValida), ['2026-12-31', '2027-02-01', null, null]);
  });
  test('planilha em ANSI mantém acentos e coordenadas; linha ruim não derruba as outras', async () => {
    const csv = 'código;endereço;cidade;latitude;longitude;preço;preço mensal\nZ-1;Av. São João, 10;São Paulo;-23.695;-46,556;1.800,00;\nZ-2;Rua B;Mauá;-23695;-46.5;100;\nZ-3;Rua C;Mauá;;;;2.900,00\nP-001;Rua D;Mauá;;;10;\nZ-1;Rua E;Mauá;;;10;';
    const arq = { arquivo: [Buffer.from(csv, 'latin1'), 'a.csv', 'text/csv'] };
    const sim = ok(await adm.form('/api/importacao/paineis?simular=1', arq));
    assert.deepEqual(sim.linhas.map((l: any) => l.erro), ['', 'latitude inválida', '', 'face já cadastrada', 'face já cadastrada']);
    const r = ok(await adm.form('/api/importacao/paineis', arq));
    assert.equal(r.importados, 2);
    const l = (await adm.get('/api/paineis')).d;
    const z1 = l.find((p: any) => p.codigo === 'Z-1'), z3 = l.find((p: any) => p.codigo === 'Z-3');
    assert.equal(z1.endereco, 'Av. São João, 10'); assert.equal(z1.lat, -23.695); assert.equal(z1.lng, -46.556); assert.equal(z3.valorMes, 2900);
  });
  test('contratos em andamento entram com reservas, conflitos apontados e prévia que não grava', async () => {
    const d = (n: number) => addDays(today(), n).split('-').reverse().join('/');
    const csv = ['contrato;cliente;agência;campanha;face;início;fim;situação;valor;pi',
      `V-10;Padaria Nova;Agência Sol;Natal;Z-1;${d(-10)};${d(17)};confirmado;1500,00;AG-9`, `V-10;Padaria Nova;Agência Sol;Natal;Z-3;${d(-10)};${d(17)};confirmado;2000;`,
      `V-11;Rota Sul Veículos;;Verão;Z-1;${d(0)};${d(13)};confirmado;900;`, `V-12;Rota Sul Veículos;;Futuro;Z-1;${d(30)};${d(43)};opção;;`,
      `V-13;Antiga;;Passado;Z-1;${d(-60)};${d(-47)};confirmado;700;`, `V-14;X;;Y;NAO-EXISTE;${d(1)};${d(2)};;1;`].join('\n');
    const antes = (await adm.get('/api/contratos')).d.length;
    const sim = ok(await adm.post('/api/importacao/contratos?simular=1', { texto: csv }));
    assert.equal((await adm.get('/api/contratos')).d.length, antes, 'prévia não grava');
    assert.match(sim.linhas[2].erro, /já está confirmada/); assert.match(sim.linhas[5].erro, /não cadastrada/); assert.match(sim.linhas[0].aviso, /cliente será criado/);
    const r = ok(await adm.post('/api/importacao/contratos', { texto: csv }));
    assert.equal(r.importados, 4); assert.equal(r.contratos, 3);
    const ks = (await adm.get('/api/contratos')).d, k = (x: string) => ks.find((y: any) => y.numero === x);
    assert.equal(k('V-10').valor, 3500); assert.equal(k('V-10').status, 'ativo'); assert.equal(k('V-10').nFaces, 2); assert.equal(k('V-10').agenciaNome, 'Agência Sol');
    assert.equal(k('V-12').status, 'proposta'); assert.ok(k('V-12').valor > 0); assert.equal(k('V-13').status, 'encerrado');
    const os = (await adm.get('/api/os')).d.filter((o: any) => o.contratoId === k('V-10').id);
    assert.ok(os.filter((o: any) => o.tipo === 'colagem').every((o: any) => o.status === 'concluida'), 'colagem antiga não volta para o roteiro');
    assert.ok(os.some((o: any) => o.tipo === 'retirada' && o.status === 'aberta'));
    const p = ok(await adm.post('/api/importacao/parcelas', { texto: `contrato;descrição;vencimento;valor;pago em\nV-10;1/2;${d(-5)};1750;${d(-4)}\nV-10;2/2;${d(25)};1750;\nV-99;1/1;${d(1)};5;` }));
    assert.deepEqual([p.importados, p.ignorados], [2, 1]);
    assert.equal((await completo(k('V-10').id)).contrato.recebido, 1750);
  });
});

describe('LED', () => {
  test('relatório do player soma por dia e reimportar não duplica', async () => {
    const k = (await adm.get('/api/contratos')).d.find((x: any) => x.campanha === 'Feirão de Seminovos');
    const dia = (x: number) => addDays(today(), x).split('-').reverse().join('/');
    await pool.query('DELETE FROM exibicoes WHERE contrato_id = $1', [k.id]);
    const texto = `Data;Painel;Campanha;Exibições\n${dia(-1)};P-008;Feirão de Seminovos;1000\n${dia(-1)};P-008;${k.numero};50\n${dia(-2)};P-008;Feirao de seminovos;1080\n${dia(-1)};P-008;Desconhecida;5`;
    const r = ok(await carlos.post('/api/exibicoes/importar', { texto }));
    assert.deepEqual([r.dias, r.insercoes, r.nErros], [2, 2130, 1]);
    ok(await carlos.post('/api/exibicoes/importar', { texto }));
    const e = (await completo(k.id)).exibicoes[0];
    assert.equal(e.exibidas, 2130); assert.ok(e.previstas >= 1080 && e.previstas % 1080 === 0); assert.ok(e.pct != null);
    assert.ok((await mar.get('/api/portal')).d.campanhas.find((x: any) => x.id === k.id).exibicoes.length);
  });
});

describe('backup', () => {
  test('baixa com fotos e restaura numa empresa vazia', async () => {
    const b = await adm.get('/api/empresa/backup');
    assert.equal(b.d.versao, 2); assert.ok(b.d.arquivos.length > 5 && b.d.arquivos[0].conteudo);
    const arq = { arquivo: [Buffer.from(JSON.stringify(b.d)), 'b.json', 'application/json'] };
    assert.equal((await adm.form('/api/empresa/restaurar', arq)).s, 422, 'não sobrescreve empresa em uso');
    const x = await nova('Restaurada');
    const r = ok(await x.form('/api/empresa/restaurar', arq));
    assert.equal(r.contratos, b.d.contratos.length);
    const ks = (await x.get('/api/contratos')).d;
    assert.equal(ks.length, (await adm.get('/api/contratos')).d.length);
    assert.ok(!ks.some((k: any) => b.d.contratos.some((o: any) => o.id === k.id)), 'ids novos');
    const f = (await x.get('/api/campo/fotos')).d[0];
    assert.equal((await x.get(`/api/arquivos/${f.arquivoId}`)).s, 200);
    const cru = async (c: C, u: string) => JSON.stringify((await c.get(u)).d.map((l: any) => [l.descricao, l.valor, l.status]).sort());
    assert.equal(await cru(x, '/api/lancamentos'), await cru(adm, '/api/lancamentos'));
    assert.equal((await ana.form('/api/empresa/restaurar', arq)).s, 403);
  });
});

describe('assinatura', () => {
  const venceTeste = (id: string) => pool.query(`UPDATE empresas SET config = jsonb_set(config, '{plano,trialAte}', to_jsonb((hoje() - 1)::text)) WHERE id = $1`, [id]);
  test('escolher plano não libera o acesso: só a fatura paga', async () => {
    const x = await nova('Assinante'), eid = x.sessao.empresaId;
    await venceTeste(eid);
    assert.equal((await x.post('/api/clientes', { nome: 'A' })).s, 402);
    ok(await x.post('/api/empresa/plano', { id: 'essencial' }));
    assert.equal((await x.post('/api/clientes', { nome: 'A' })).s, 402);
    const { faturas, modo } = ok(await x.get('/api/empresa/faturas'));
    assert.equal(modo, 'simulado'); assert.equal(faturas[0].valor, 199);
    ok(await x.post(`/api/empresa/faturas/${faturas[0].id}/simular`));
    assert.equal((await x.post(`/api/empresa/faturas/${faturas[0].id}/simular`)).s, 422, 'pagar duas vezes não soma');
    ok(await x.post('/api/clientes', { nome: 'A' }), 201);
    await pool.query('UPDATE faturas SET vencimento = hoje() - 34 WHERE empresa_id = $1', [eid]); // um mês depois
    await pool.query(`UPDATE empresas SET config = jsonb_set(config, '{plano,proximaCobranca}', to_jsonb((hoje() - 3)::text)) WHERE id = $1`, [eid]);
    ok(await x.post('/api/clientes', { nome: 'B' }), 201);
    assert.ok((await gerarFaturas()) >= 1); assert.equal(await gerarFaturas(), 0);
    await pool.query(`UPDATE empresas SET config = jsonb_set(config, '{plano,proximaCobranca}', to_jsonb((hoje() - 8)::text)) WHERE id = $1`, [eid]);
    assert.equal((await x.post('/api/clientes', { nome: 'C' })).s, 402, 'passou da tolerância');
  });
  test('Asaas: assina, recebe o aviso de pagamento e libera; aviso sem token é ignorado', async () => {
    const pay = `pay_${Date.now()}`, sub = `sub_${Date.now()}`; // o banco de teste guarda as rodadas anteriores
    const chamadas: string[] = [];
    const falso = http.createServer((rq, rs) => { let b = ''; rq.on('data', (d) => (b += d)); rq.on('end', () => {
      chamadas.push(`${rq.method} ${rq.url}`); rs.setHeader('content-type', 'application/json');
      if (rq.headers.access_token !== 'chave') { rs.statusCode = 401; return rs.end('{}'); }
      rs.end(JSON.stringify(rq.url === '/customers' ? { id: 'cus_1' } : rq.url!.endsWith('/payments') ? { data: [{ id: pay, status: 'PENDING', value: 449, dueDate: addDays(today(), 1), invoiceUrl: 'https://asaas.exemplo/i/1' }] } : { id: sub }));
    }); }).listen(0);
    env.asaasKey = 'chave'; env.asaasUrl = `http://127.0.0.1:${(falso.address() as AddressInfo).port}`; env.asaasWebhookToken = process.env.ASAAS_WEBHOOK_TOKEN!;
    try {
      const x = await nova('Com Asaas'); await venceTeste(x.sessao.empresaId);
      assert.equal((await x.post('/api/empresa/plano', { id: 'pro' })).s, 422, 'pede o CNPJ');
      ok(await x.patch('/api/empresa/config', { empresa: { razao: 'Com Asaas', cnpj: '11.222.333/0001-81', cidade: '', uf: 'SP', email: 'a@a.com', telefone: '' } }));
      const r = ok(await x.post('/api/empresa/plano', { id: 'pro' }));
      assert.equal(r.fatura.link, 'https://asaas.exemplo/i/1');
      assert.deepEqual(chamadas, ['POST /customers', 'POST /subscriptions', `GET /subscriptions/${sub}/payments`]);
      const aviso = (h: any) => new C().r('POST', '/api/webhooks/asaas', { event: 'PAYMENT_RECEIVED', payment: { id: pay, subscription: sub, value: 449, dueDate: addDays(today(), 1) } }, undefined, h);
      assert.equal((await aviso({})).s, 401);
      assert.equal((await x.post('/api/clientes', { nome: 'A' })).s, 402);
      ok(await aviso({ 'asaas-access-token': env.asaasWebhookToken })); ok(await aviso({ 'asaas-access-token': env.asaasWebhookToken }));
      ok(await x.post('/api/clientes', { nome: 'A' }), 201);
      assert.equal(ok(await x.get('/api/empresa')).plano.proximaCobranca, addMonths(addDays(today(), 1), 1), 'aviso repetido não soma outro mês');
    } finally { env.asaasKey = ''; falso.close(); }
  });
  test('visão do dono é só para quem está em DONO_EMAILS', async () => {
    assert.equal((await adm.get('/api/assinantes')).s, 403);
    env.donos.push('admin@paineisabc.exemplo');
    try { assert.ok(ok(await adm.get('/api/assinantes')).length >= 2); } finally { env.donos.pop(); }
  });
});

describe('tour pelo sistema', () => {
  test('aparece uma vez por perfil e fica dispensado em todos os aparelhos', async () => {
    const x = await nova('Com tour');
    assert.equal(x.sessao.tourPendente, true);
    assert.equal((await new C().post('/api/auth/tour')).s, 401);
    assert.equal(ok(await x.post('/api/auth/tour')).tourPendente, false);
    const y = new C(); assert.equal(ok(await y.post('/api/auth/entrar', { email: x.email, senha: 'senha-forte-9' })).tourPendente, false);
    assert.equal(ok(await ana.get('/api/auth/sessao')).tourPendente, true, 'não muda para as outras pessoas');
  });
});
