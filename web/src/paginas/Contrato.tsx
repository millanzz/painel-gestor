import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  addDays, ARTE_ST, CONTRATO_ST, dividirParcelas, ITEM_LBL, ITEM_TIPOS, linkWhatsApp, fdate, FIN_CAT_LBL, money, pct, RESERVA_ST, TIPO_LBL, today, VERIFICACAO,
} from '@shared';
import { api, urlArquivo } from '../api';
import { useSessao } from '../sessao';
import { abrirArquivo, Badge, Campo, Carregando, Dialogo, ErroCaixa, Etiqueta, MaisAcoes, useAvisos } from '../ui/base';
import { FormGaveta } from '../ui/formulario';
import { Icone } from '../ui/icones';
import { EntregaLed } from '../ui/Arte';
import { ConferirFoto } from './Campo';
import NovaReserva from './NovaReserva';

const quando = (iso: string) => {
  const d = new Date(iso);
  const hoje = new Date();
  const ontem = new Date(Date.now() - 864e5);
  const h = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === hoje.toDateString()) return `hoje, ${h}`;
  if (d.toDateString() === ontem.toDateString()) return `ontem, ${h}`;
  return `${d.toLocaleDateString('pt-BR')}, ${h}`;
};

export default function Contrato() {
  const { id } = useParams();
  const { sessao, edita, vê } = useSessao();
  const qc = useQueryClient();
  const nav = useNavigate();
  const { avisar, confirmar } = useAvisos();
  const q = useQuery({ queryKey: ['contrato', id], queryFn: () => api.get(`/contratos/${id}/completo`) });
  const equipe = useQuery({ queryKey: ['equipe'], queryFn: () => api.get<any[]>('/empresa/equipe') });
  const clientes = useQuery({ queryKey: ['clientes'], queryFn: () => api.get<any[]>('/clientes') });
  const [addFaces, setAddFaces] = useState(false);
  const [editar, setEditar] = useState(false);
  const [parcelas, setParcelas] = useState(false);
  const [cancelar, setCancelar] = useState(false);
  const [aditivoAberto, setAditivo] = useState(false);
  const [piAg, setPiAg] = useState(false);
  const [item, setItem] = useState<any>(null);
  const [valor, setValor] = useState<string>('');
  const [erro, setErro] = useState<unknown>(null);
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => { if (q.data) setValor(String(q.data.contrato.valor)); }, [q.data?.contrato.valor]);
  if (q.isLoading) return <Carregando />;
  if (q.error) return <div className="miolo"><ErroCaixa erro={q.error} /></div>;
  const { contrato: k, reservas, calculo: c, lancamentos, arte, fotos, atividade, limite, itens, producao, aditivo, vencidas, exibicoes, link } = q.data;
  const total = k.valor + (k.producao || 0);
  const admin = sessao?.perfil === 'admin';
  const podeEditar = edita('contratos') && !['encerrado', 'cancelado'].includes(k.status);
  const atualizar = () => ['contrato', 'contratos', 'agenda', 'inicio', 'lancamentos', 'os'].forEach((x) => qc.invalidateQueries({ queryKey: [x] }));

  const acao = async (fn: () => Promise<any>, msg?: string | ((r: any) => string)) => {
    setOcupado(true); setErro(null);
    try { const r = await fn(); atualizar(); if (msg) avisar(typeof msg === 'function' ? msg(r) : msg); return r; } catch (x) { setErro(x); } finally { setOcupado(false); }
  };

  const salvarValor = () => {
    const v = Number(valor);
    if (!isNaN(v) && v !== k.valor) acao(() => api.patch(`/contratos/${k.id}`, { valor: v }), 'Valor atualizado.');
  };

  const obterLink = async () => link || (await api.post(`/contratos/${k.id}/link`)).url as string;
  const copiarLink = () => acao(async () => { const u = await obterLink(); await navigator.clipboard?.writeText(u).catch(() => {}); return u; }, 'Link da proposta copiado.');
  const mandarWhats = () => {
    const jan = window.open('', '_blank'); // aberta já no clique, senão o navegador bloqueia
    acao(async () => {
      try {
        const u = await obterLink(), cli = clientes.data?.find((x) => x.id === (k.agenciaId || k.clienteId));
        const msg = `Olá${cli?.contato ? `, ${cli.contato.split(' ')[0]}` : ''}! Segue a proposta da campanha "${k.campanha}", com fotos e mapa dos painéis: ${u}`;
        if (jan) jan.location.href = linkWhatsApp(cli?.telefone || '', msg);
      } catch (x) { jan?.close(); throw x; }
    });
  };
  const aprovar = () => acao(() => api.post(`/contratos/${k.id}/aprovar`), (r: any) => r.mensagem);
  const emitir = () => acao(() => api.post(`/contratos/${k.id}/emitir-pi`), (r) => `${r.piNumero} emitido. Faces confirmadas.`).then((r) => r && abrirArquivo(`/pdf/contratos/${k.id}/pi`));

  /* ---- próximo passo ---- */
  let passo: { titulo: string; texto: string; botao?: string; fazer?: () => void; outro?: [string, () => void] } | null = null;
  const faltaParcelas = !lancamentos.some((l: any) => l.categoria === 'contrato');
  if (k.status === 'proposta') {
    passo = !reservas.length
      ? { titulo: 'adicionar faces', texto: 'Escolha as faces e o período. Elas ficam em opção enquanto o cliente decide.', botao: 'Adicionar faces', fazer: () => setAddFaces(true) }
      : { titulo: 'aprovar a proposta', texto: c.desconto > limite + 0.01 ? `O desconto de ${pct(c.desconto)} passa do seu limite de ${pct(limite)}. Ao aprovar, vai para o administrador.` : `Desconto de ${pct(c.desconto)}, dentro do seu limite. ${k.aceitoEm ? 'O cliente já aceitou pelo portal.' : 'Envie a proposta e aprove quando o cliente aceitar.'}`, botao: 'Aprovar proposta', fazer: () => acao(() => api.post(`/contratos/${k.id}/aprovar`), (r) => r.mensagem) };
  } else if (k.status === 'aprovacao') {
    passo = admin
      ? { titulo: 'aprovar o desconto', texto: `${pct(c.desconto)} sobre a tabela de ${money(c.tabela)}. O comercial pode aprovar até ${pct(15)}.`, botao: 'Aprovar desconto', fazer: () => acao(() => api.post(`/contratos/${k.id}/desconto`, { aprovar: true }), 'Desconto aprovado.') }
      : { titulo: 'aguardando o administrador', texto: `O desconto de ${pct(c.desconto)} precisa da aprovação do administrador.` };
  } else if (k.status === 'aprovada' && k.agenciaNome && !k.piAgenciaNumero) {
    passo = { titulo: 'registrar o PI da agência', texto: `Guarde o número e o documento que a ${k.agenciaNome} enviou. Ele aparece na nossa autorização.`, botao: 'Registrar PI da agência', fazer: () => setPiAg(true), outro: ['Emitir sem ele', emitir] };
  } else if (k.status === 'aprovada') {
    passo = { titulo: 'emitir o PI', texto: 'O PI confirma as faces, cria as ordens de colagem para o campo e o acompanhamento do material.', botao: 'Emitir PI', fazer: () => acao(() => api.post(`/contratos/${k.id}/emitir-pi`), (r) => `${r.piNumero} emitido. Faces confirmadas.`).then((r) => r && abrirArquivo(`/pdf/contratos/${k.id}/pi`)) };
  } else if (k.status === 'ativo' && aditivo) {
    passo = { titulo: 'confirmar o aditivo', texto: `${aditivo.faces} face(s) incluída(s) depois do PI ainda estão em opção. Confirme com o valor combinado.`, botao: 'Confirmar aditivo', fazer: () => setAditivo(true) };
  } else if (k.status === 'ativo' && faltaParcelas && edita('lancamentos')) {
    passo = { titulo: 'lançar as parcelas', texto: 'O financeiro passa a cobrar pela régua e o cliente vê os pagamentos no portal.', botao: 'Gerar parcelas', fazer: () => setParcelas(true) };
  } else if (k.status === 'ativo' && arte && arte.status !== 'recebido') {
    passo = { titulo: 'garantir o material', texto: `${arte.necessario}. Prazo ${fdate(arte.prazo)}.`, botao: 'Ver material', fazer: () => nav('/artes') };
  } else if (k.status === 'encerrado' && edita('contratos')) {
    passo = { titulo: 'renovar', texto: 'Cria uma proposta com as mesmas faces logo depois do fim, com o mesmo desconto.', botao: 'Criar renovação', fazer: () => acao(() => api.post(`/contratos/${k.id}/renovar`), (r) => `Renovação ${r.numero} criada${r.fila ? `, ${r.fila} face(s) na fila` : ''}.`).then((r) => r && nav(`/contratos/${r.id}`)) };
  }

  if (vencidas.length && !['encerrado', 'cancelado'].includes(k.status) && edita('contratos')) {
    passo = { titulo: 'resolver a opção vencida', texto: `O prazo acabou e estas faces foram liberadas: ${vencidas.join(', ')}. Reative as que continuam livres ou tire do contrato.`, botao: 'Reativar opções',
      fazer: () => acao(() => api.post(`/contratos/${k.id}/reativar`), (r) => r.ocupadas.length ? `${r.reativadas.length} reativada(s). Já ocupada(s): ${r.ocupadas.join(', ')}.` : 'Faces reservadas de novo.') };
  }
  if (k.status === 'proposta' && reservas.length && !vencidas.length && !k.aceitoEm) {
    passo = { titulo: k.recusadoEm ? 'refazer a proposta' : link ? 'esperar a resposta do cliente' : 'enviar a proposta', texto: k.recusadoEm ? `O cliente recusou${k.recusadoMotivo ? `: "${k.recusadoMotivo}"` : ''}. Ajuste o valor ou as condições e envie de novo.` : link ? `${k.linkVistoEm ? 'O cliente já abriu o link.' : 'O cliente ainda não abriu o link.'} As faces ficam seguras até ${fdate(k.validadeProposta)}.` : 'O cliente abre um link com fotos, mapa e valores e aceita sem precisar de conta.',
      botao: 'Enviar por WhatsApp', fazer: mandarWhats, outro: [c.desconto > limite + 0.01 ? 'Pedir aprovação do desconto' : 'Aprovar sem o aceite', aprovar] };
  }

  const etapas: [string, string][] = [['proposta', 'Proposta'], ['aprovada', 'Aprovada'], ['ativo', 'PI emitido'], ['encerrado', 'Encerrado']];
  const ordem = { proposta: 0, aprovacao: 0, aprovada: 1, ativo: 2, encerrado: 3, cancelado: -1 } as Record<string, number>;
  const atual = ordem[k.status];
  const arteIdx = arte ? ARTE_ST.findIndex(([s]) => s === arte.status) : -1;
  const docPrincipal = k.piNumero ? 'pi' : 'proposta';

  return (
    <>
      <div className="cab compacto">
        <nav className="trilha" aria-label="Trilha"><Link to="/contratos">Vendas</Link><span aria-hidden="true">/</span><span className="mono" style={{ color: 'var(--c-text)' }}>{k.numero}</span></nav>
        <div className="linha g-100">
          <button className="btn btn-sec btn-sm" onClick={() => abrirArquivo(`/pdf/contratos/${k.id}/${docPrincipal}`)}><Icone n="pdf" />{k.piNumero ? 'PI em PDF' : 'Proposta em PDF'}</button>
          <MaisAcoes>{(f) => <>
            {podeEditar && <button onClick={() => { f(); setEditar(true); }}><Icone n="editar" />Editar dados</button>}
            {k.piNumero && <button onClick={() => { f(); abrirArquivo(`/pdf/contratos/${k.id}/proposta`); }}><Icone n="pdf" />Proposta em PDF</button>}
            {edita('contratos') && ['proposta', 'aprovada'].includes(k.status) && reservas.length > 0 && <button onClick={() => { f(); copiarLink(); }}><Icone n="link" />Copiar link da proposta</button>}
            {link && edita('contratos') && <button onClick={() => { f(); acao(() => api.del(`/contratos/${k.id}/link`), 'Link desativado. Quem tinha não abre mais.'); }}><Icone n="fechar" />Desativar link</button>}
            {podeEditar && <button onClick={() => { f(); setPiAg(true); }}><Icone n="pdf" />PI da agência</button>}
            {fotos.length > 0 && <button onClick={() => { f(); abrirArquivo(`/pdf/contratos/${k.id}/veiculacao`); }}><Icone n="camera" />Relatório de veiculação</button>}
            {edita('contratos') && ['ativo', 'encerrado'].includes(k.status) && <button onClick={() => { f(); acao(() => api.post(`/contratos/${k.id}/renovar`), (r) => `Renovação ${r.numero} criada.`).then((r) => r && nav(`/contratos/${r.id}`)); }}><Icone n="restaurar" />Renovar</button>}
            {admin && k.status === 'aprovacao' && <button onClick={() => { f(); acao(() => api.post(`/contratos/${k.id}/desconto`, { aprovar: false }), 'Desconto recusado. Voltou para proposta.'); }}>Recusar desconto</button>}
            {edita('contratos') && !['cancelado', 'encerrado'].includes(k.status) && <><hr /><button className="perigo" onClick={() => { f(); setCancelar(true); }}>Cancelar contrato</button></>}
            {admin && <button className="perigo" onClick={async () => { f(); if (await confirmar({ titulo: `Excluir ${k.numero}?`, texto: 'O contrato vai para a lixeira e as faces em opção são liberadas.', ok: 'Excluir', perigo: true })) acao(() => api.del(`/contratos/${k.id}`), 'Contrato excluído.').then(() => nav('/contratos')); }}>Excluir</button>}
          </>}</MaisAcoes>
        </div>
      </div>

      <div className="linha wrap" style={{ alignItems: 'stretch', flex: 1 }}>
        <div className="pilha g-400" style={{ flex: '999 1 520px', minWidth: 0, padding: 'var(--s-400)' }}>
          <div className="pilha g-150">
            <div className="pilha g-050">
              <h1 className="h-big">{k.campanha}</h1>
              <span className="t2">{k.nFaces || 0} face(s){k.ini ? ` · ${fdate(k.ini)} a ${fdate(k.fim)}` : ''}</span>
            </div>
            {k.status === 'cancelado' ? <div className="etapas"><span className="etapa cancelada"><span className="bola">✕</span>Cancelado em {fdate(k.canceladoEm)}</span></div> : (
              <ol className="etapas" aria-label="Etapas do contrato">
                {etapas.map(([s, t], i) => (
                  <li key={s} className={`etapa ${i < atual || (i === atual && s === 'encerrado') ? 'feita' : i === atual ? 'atual' : ''}`} aria-current={i === atual ? 'step' : undefined}>
                    <span className="bola">{i < atual || (i === atual && s === 'encerrado') ? '✓' : i + 1}</span>{s === 'proposta' && k.status === 'aprovacao' ? 'Aprovação do desconto' : t}
                  </li>
                ))}
              </ol>
            )}
          </div>

          <ErroCaixa erro={erro} />
          {passo && (
            <section className="chamada" aria-labelledby="h-prox">
              <div className="pilha g-050" style={{ flex: '1 1 320px', minWidth: 0 }}>
                <h2 id="h-prox" className="h-card" style={{ color: 'var(--c-brand-h)' }}>Próximo passo: {passo.titulo}</h2>
                <p className="xs" style={{ color: '#3D444E' }}>{passo.texto}</p>
              </div>
              {passo.botao && (passo.botao === 'Ver material' ? vê('artes') : passo.botao === 'Gerar parcelas' ? edita('lancamentos') : edita('contratos')) && <button className="btn btn-pri" disabled={ocupado} onClick={passo.fazer}>{passo.botao}</button>}
              {passo.outro && edita('contratos') && <button className="btn btn-sec" disabled={ocupado} onClick={passo.outro[1]}>{passo.outro[0]}</button>}
            </section>
          )}

          <section aria-labelledby="h-faces" className="pilha g-150">
            <div className="linha entre">
              <h2 id="h-faces" className="h-sec">Faces</h2>
              {podeEditar && edita('reservas') && <button className="btn btn-sec btn-sm" onClick={() => setAddFaces(true)}><Icone n="mais" />Adicionar faces</button>}
            </div>
            <div className="card tabela-wrap">
              {reservas.length ? (
                <table className="tabela" style={{ minWidth: 560 }}>
                  <thead><tr><th>Face</th><th>Local</th><th>Período</th><th>Situação</th><th className="dir">Tabela</th>{podeEditar && <th />}</tr></thead>
                  <tbody>
                    {reservas.map((r: any) => (
                      <tr key={r.id}>
                        <td><span className="mono" style={{ fontWeight: 500 }}>{r.painelCodigo}</span><div className="sm t3">{TIPO_LBL[r.painelTipo]}{r.painelTipo === 'led' ? ` · ${r.slots} cota(s)` : ''}</div></td>
                        <td className="xs">{r.endereco || '—'}</td>
                        <td className="xs">{fdate(r.ini)} a {fdate(r.fim)}</td>
                        <td><Etiqueta par={RESERVA_ST[r.status]} />{r.status === 'reservado' && <div className="sm t3">{r.validade ? `até ${fdate(r.validade)}` : 'segura até o PI'}</div>}</td>
                        <td className="dir mono">{r.status === 'fila' ? '—' : money(r.tabela)}</td>
                        {podeEditar && <td className="dir">{['reservado', 'fila', 'expirada'].includes(r.status) && edita('reservas') && (
                          <button className="icone-btn" aria-label={`Tirar ${r.painelCodigo}`} onClick={async () => { if (await confirmar({ titulo: `Tirar ${r.painelCodigo} do contrato?`, ok: 'Tirar', perigo: true })) acao(() => api.del(`/reservas/${r.id}`), 'Face retirada.'); }}><Icone n="lixeira" /></button>
                        )}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : <div className="vazio">Nenhuma face ainda.</div>}
            </div>
          </section>

          {(itens.length > 0 || podeEditar) && (
            <section aria-labelledby="h-prod" className="pilha g-150">
              <div className="linha entre">
                <h2 id="h-prod" className="h-sec">Produção</h2>
                {podeEditar && <button className="btn btn-sec btn-sm" onClick={() => setItem({ tipo: 'impressao', quantidade: 1, contratoId: k.id })}><Icone n="mais" />Adicionar item</button>}
              </div>
              {itens.length ? (
                <div className="card tabela-wrap">
                  <table className="tabela">
                    <thead><tr><th>Item</th><th className="dir">Qtd.</th><th className="dir esconde-movel">Unitário</th><th className="dir">Total</th></tr></thead>
                    <tbody>{itens.map((i: any) => (
                      <tr key={i.id} className={podeEditar ? 'clicavel' : ''} onClick={() => podeEditar && setItem(i)}>
                        <td>{ITEM_LBL[i.tipo]}{i.descricao && <div className="sm t3">{i.descricao}</div>}</td><td className="dir mono">{String(i.quantidade).replace('.', ',')}</td>
                        <td className="dir mono esconde-movel">{money(i.valorUnitario)}</td><td className="dir mono">{money(i.quantidade * i.valorUnitario)}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              ) : <p className="xs t2">Impressão, lona e instalação cobradas à parte da veiculação entram aqui.</p>}
            </section>
          )}

          {fotos.length > 0 && (
            <section id="fotos" aria-labelledby="h-fotos" className="pilha g-150">
              <div className="linha entre"><h2 id="h-fotos" className="h-sec">Fotos da veiculação</h2><button className="btn btn-txt" onClick={() => abrirArquivo(`/pdf/contratos/${k.id}/veiculacao`)}>Relatório em PDF</button></div>
              <div className="fotos">
                {fotos.map((f: any) => (
                  <figure key={f.id} className="pilha g-100">
                    <a className="foto" href={urlArquivo(f.arquivoId)} target="_blank" rel="noreferrer"><img src={urlArquivo(f.arquivoId)} alt={`Foto de ${f.painelCodigo}`} loading="lazy" /></a>
                    <figcaption className="pilha"><span style={{ fontWeight: 500 }} className="mono">{f.painelCodigo}</span><span className="sm t2">{fdate(f.data)}</span>
                      <span className={`sm ${f.verificacao === 'ok' ? 'ok-t' : 'warn-t'}`}>{VERIFICACAO[f.verificacao]?.[0]}{f.distanciaM != null ? ` · ${f.distanciaM} m do ponto` : ''}</span>
                      <ConferirFoto f={f} /></figcaption>
                  </figure>
                ))}
              </div>
            </section>
          )}

          <section aria-labelledby="h-hist" className="pilha g-150">
            <h2 id="h-hist" className="h-sec">Atividade</h2>
            {atividade.length ? (
              <ol className="atividade">
                {atividade.map((a: any, i: number) => (
                  <li key={i}><span className="marca" aria-hidden="true" />
                    <div><span style={{ fontWeight: 500 }}>{a.autorNome}</span> {a.acao} {a.tabela === 'contratos' ? '' : `· ${a.rotulo}`}
                      {a.mudancas?.length ? <span className="t2"> ({a.mudancas.join('; ')})</span> : null}
                      <span className="t3"> · {quando(a.quando)}</span></div>
                  </li>
                ))}
              </ol>
            ) : <p className="t2 xs">Sem atividade registrada.</p>}
          </section>
        </div>

        <aside aria-label="Detalhes" className="pilha g-300" style={{ flex: '1 1 300px', minWidth: 0, borderLeft: '1px solid var(--c-line)', padding: 'var(--s-300)', background: '#FCFCFD' }}>
          <dl className="pilha">
            <div className="prop"><dt>Situação</dt><dd><Etiqueta par={CONTRATO_ST[k.status]} /></dd></div>
            <div className="prop"><dt>Cliente</dt><dd>{k.clienteNome}</dd></div>
            <div className="prop"><dt>Agência</dt><dd className={k.agenciaNome ? '' : 't3'}>{k.agenciaNome || 'Sem agência'}</dd></div>
            <div className="prop"><dt>Vendedor</dt><dd>{k.vendedorNome || '—'}</dd></div>
            {k.piNumero && <div className="prop"><dt>PI</dt><dd className="mono">{k.piNumero} · {fdate(k.piData)}</dd></div>}
            {k.piAgenciaNumero && <div className="prop"><dt>PI da agência</dt><dd className="mono">{k.piAgenciaArquivoId ? <a href={urlArquivo(k.piAgenciaArquivoId)} target="_blank" rel="noreferrer">{k.piAgenciaNumero}</a> : k.piAgenciaNumero}</dd></div>}
            {k.status === 'proposta' && <div className="prop"><dt>Validade</dt><dd className={k.validadeProposta < today() ? 'warn-t' : ''}>{fdate(k.validadeProposta)}</dd></div>}
            {k.aceitoEm && <div className="prop"><dt>Aceite</dt><dd className="ok-t">{k.aceitoPor}{k.aceite?.via === 'link' ? ' pelo link' : ' pelo portal'}<div className="sm t2">{new Date(k.aceitoEm).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}{k.aceite?.documento ? ` · ${k.aceite.documento}` : ''}</div></dd></div>}
          </dl>

          <div className="pilha g-050" style={{ borderTop: '1px solid var(--c-line)', paddingTop: 'var(--s-300)' }}>
            <span className="sm t2">Valor da veiculação</span>
            {podeEditar && ['proposta', 'aprovacao', 'aprovada'].includes(k.status) ? (
              <input aria-label="Valor do contrato" className="entrada mono" style={{ fontSize: 22, height: 44 }} type="number" step="0.01" value={valor}
                onChange={(e) => setValor(e.target.value)} onBlur={salvarValor} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
            ) : <span className="mono" style={{ fontSize: 28, lineHeight: '36px', fontWeight: 500 }}>{money(k.valor)}</span>}
            <dl style={{ marginTop: 8, display: 'grid', gridTemplateColumns: '1fr auto', gap: '8px 12px' }} className="xs">
              <dt className="t2">Tabela{c.volumePct ? '' : ''}</dt><dd className="mono">{money(c.tabela)}</dd>
              <dt className="t2">Desconto</dt><dd className="mono">{pct(c.desconto)}</dd>
              {c.volumePct > 0 && <><dt className="t2">Sugerido com volume ({pct(c.volumePct)})</dt><dd className="mono">{money(c.sugerido)}</dd></>}
              {k.producao > 0 && <><dt className="t2">Produção{producao?.custo > 0 ? ` (margem ${money(producao.valor - producao.custo)})` : ''}</dt><dd className="mono">{money(k.producao)}</dd><dt style={{ fontWeight: 500 }}>Total para o cliente</dt><dd className="mono" style={{ fontWeight: 500 }}>{money(total)}</dd></>}
              {c.comAgencia > 0 && <><dt className="t2">Comissão da agência</dt><dd className="mono">−{money(c.comAgencia)}</dd></>}
              {c.comVendedor > 0 && <><dt className="t2">Comissão do vendedor</dt><dd className="mono">−{money(c.comVendedor)}</dd></>}
              {(c.comAgencia > 0 || c.comVendedor > 0) && <><dt style={{ fontWeight: 500 }}>Veiculação líquida</dt><dd className="mono" style={{ fontWeight: 500 }}>{money(c.liquido)}</dd></>}
            </dl>
            {['proposta', 'aprovada', 'aprovacao'].includes(k.status) && (
              <span className={`sm ${c.desconto > limite + 0.01 ? 'warn-t' : 'ok-t'}`} style={{ marginTop: 8 }}>
                {k.descontoAprovadoPor ? `Desconto aprovado por ${k.descontoAprovadoPor}.` : c.desconto > limite + 0.01 ? `Acima do seu limite de ${pct(limite)}: precisa de aprovação.` : `Dentro do limite de ${pct(limite)}. Não precisa de aprovação.`}
              </span>
            )}
          </div>

          {exibicoes.length > 0 && k.piNumero && (
            <div className="pilha g-150" style={{ borderTop: '1px solid var(--c-line)', paddingTop: 'var(--s-300)' }}><span className="h-card">Exibições no LED</span><EntregaLed itens={exibicoes} /></div>
          )}

          {arte && (
            <div className="pilha g-100" style={{ borderTop: '1px solid var(--c-line)', paddingTop: 'var(--s-300)' }}>
              <div className="linha entre" style={{ alignItems: 'baseline' }}><span className="h-card">Material</span>{arte.prazo && <span className="sm t2">até {fdate(arte.prazo)}</span>}</div>
              <div aria-hidden="true" style={{ display: 'grid', gridTemplateColumns: `repeat(${ARTE_ST.length}, minmax(0, 1fr))`, gap: 4 }}>
                {ARTE_ST.map((_, i) => <span key={i} style={{ height: 4, borderRadius: 2, background: i <= arteIdx ? (arte.status === 'recebido' ? 'var(--c-ok)' : 'var(--c-brand)') : 'var(--c-line)' }} />)}
              </div>
              <span className="t2 xs">{ARTE_ST[arteIdx]?.[1]}. {arte.necessario}</span>
              {vê('artes') && <Link to="/artes" className="xs">Abrir material</Link>}
            </div>
          )}

          {vê('dinheiro') && (
            <div className="pilha g-150" style={{ borderTop: '1px solid var(--c-line)', paddingTop: 'var(--s-300)' }}>
              <div className="pilha g-050"><span className="h-card">Parcelas</span>
                {!lancamentos.length && <span className="t2 xs">Ainda não lançadas.</span>}
              </div>
              {lancamentos.length > 0 && (
                <ul className="pilha g-100 xs">
                  {lancamentos.map((l: any) => (
                    <li key={l.id} className="linha entre g-100">
                      <span className="pilha" style={{ minWidth: 0 }}>{['contrato', 'producao'].includes(l.categoria) ? `${l.categoria === 'producao' ? 'Produção' : 'Parcela'} ${l.descricao.match(/(\d+\/\d+)/)?.[1] || ''}` : FIN_CAT_LBL[l.categoria]}<span className="sm t3">{fdate(l.vencimento)}</span></span>
                      <span className="linha g-100"><span className="mono">{money(l.valor)}</span>
                        <Badge tom={l.status === 'pago' ? 'ok' : l.status === 'cancelado' ? 'neu' : l.vencimento < today() ? 'bad' : 'info'}>{l.status === 'pago' ? 'Pago' : l.status === 'cancelado' ? 'Cancelada' : l.vencimento < today() ? 'Vencida' : 'Aberta'}</Badge></span>
                    </li>
                  ))}
                </ul>
              )}
              {edita('lancamentos') && ['aprovada', 'ativo'].includes(k.status) && (
                <button className="btn btn-sec" style={{ width: '100%' }} onClick={() => setParcelas(true)}>
                  {faltaParcelas ? `Gerar parcelas de ${money(total)}` : 'Lançar mais parcelas'}
                </button>
              )}
            </div>
          )}
        </aside>
      </div>

      {addFaces && <NovaReserva faces={[]} contratoId={k.id} inicio={k.ini || undefined} fechar={() => { setAddFaces(false); atualizar(); }} />}
      {editar && (
        <FormGaveta titulo="Editar contrato" rota="/contratos" registro={k} fechar={() => setEditar(false)} invalidar={['contrato']}
          campos={[
            { k: 'campanha', rotulo: 'Campanha', obrig: true, largo: true },
            { k: 'clienteId', rotulo: 'Anunciante', tipo: 'select', obrig: true, opcoes: (clientes.data || []).filter((c) => c.tipo === 'anunciante').map((c) => [c.id, c.nome]) },
            { k: 'agenciaId', rotulo: 'Agência', tipo: 'select', opcoes: (clientes.data || []).filter((c) => c.tipo === 'agencia').map((c) => [c.id, c.nome]) },
            { k: 'vendedorId', rotulo: 'Vendedor', tipo: 'select', opcoes: (equipe.data || []).filter((m) => ['admin', 'comercial'].includes(m.perfil)).map((m) => [m.id, m.nome]) },
            { k: 'validadeProposta', rotulo: 'Proposta válida até', tipo: 'data' },
            { k: 'condicoes', rotulo: 'Condições', tipo: 'area', largo: true },
            { k: 'obs', rotulo: 'Observações internas', tipo: 'area', largo: true },
          ]} />
      )}
      {parcelas && <GerarParcelas k={k} lancamentos={lancamentos} fechar={() => setParcelas(false)} aoGerar={atualizar} />}
      {item && <FormGaveta titulo={item.id ? 'Editar item de produção' : 'Novo item de produção'} rota="/contrato-itens" registro={item.id ? item : null} padrao={item} fixos={['contratoId']} fechar={() => setItem(null)} invalidar={['contrato', 'contratos']} podeExcluir
        campos={[
          { k: 'tipo', rotulo: 'Tipo', tipo: 'select', obrig: true, opcoes: ITEM_TIPOS.map(([a, b]) => [a, b]) },
          { k: 'quantidade', rotulo: 'Quantidade', tipo: 'numero', obrig: true },
          { k: 'descricao', rotulo: 'Descrição', largo: true, ajuda: 'Ex.: lona 9×3 m para P-003. O cliente vê este texto.' },
          { k: 'valorUnitario', rotulo: 'Preço unitário (R$)', tipo: 'dinheiro', obrig: true },
          { k: 'custoUnitario', rotulo: 'Seu custo unitário (R$)', tipo: 'dinheiro', ajuda: 'Só a equipe vê. Serve para calcular a margem.' },
        ]} />}
      {aditivoAberto && aditivo && <Aditivo k={k} aditivo={aditivo} fechar={() => setAditivo(false)} aoFim={atualizar} />}
      {piAg && <PiAgencia k={k} fechar={() => setPiAg(false)} aoFim={atualizar} />}
      {cancelar && <Cancelar k={k} fechar={() => setCancelar(false)} aoCancelar={atualizar} />}
    </>
  );
}

function Aditivo({ k, aditivo, fechar, aoFim }: { k: any; aditivo: any; fechar: () => void; aoFim: () => void }) {
  const { avisar } = useAvisos();
  const [valor, setValor] = useState<number>(aditivo.sugerido);
  const [erro, setErro] = useState<unknown>(null);
  const ir = async () => { try { const r = await api.post(`/contratos/${k.id}/aditivo`, { valor }); avisar(`Aditivo confirmado. O contrato passou para ${money(r.valor)}.`); aoFim(); fechar(); } catch (x) { setErro(x); } };
  return (
    <Dialogo titulo={`Aditivo · ${k.numero}`} fechar={fechar} rodape={<><button className="btn btn-sec" onClick={fechar}>Voltar</button><button className="btn btn-pri" onClick={ir}>Confirmar {aditivo.faces} face(s)</button></>}>
      <ErroCaixa erro={erro} />
      <Campo rotulo="Valor a somar ao contrato (R$)" ajuda={`Tabela ${money(aditivo.tabela)}. A sugestão mantém o desconto do contrato.`}><input className="entrada mono" type="number" min={0} step="0.01" value={valor} onChange={(e) => setValor(Number(e.target.value))} /></Campo>
      <p className="xs t2">{money(k.valor)} + {money(valor)} = <b>{money(k.valor + valor)}</b>. As colagens entram no roteiro. Depois, lance as parcelas da diferença.</p>
    </Dialogo>
  );
}

function PiAgencia({ k, fechar, aoFim }: { k: any; fechar: () => void; aoFim: () => void }) {
  const { avisar } = useAvisos();
  const [v, setV] = useState({ numero: k.piAgenciaNumero || '', data: k.piAgenciaData || today() });
  const [arq, setArq] = useState<File | null>(null);
  const [erro, setErro] = useState<unknown>(null);
  const ir = async () => { try { await api.enviar(`/contratos/${k.id}/pi-agencia`, { ...v, arquivo: arq }); avisar('PI da agência registrado.'); aoFim(); fechar(); } catch (x) { setErro(x); } };
  return (
    <Dialogo titulo="PI da agência" fechar={fechar} rodape={<><button className="btn btn-sec" onClick={fechar}>Voltar</button><button className="btn btn-pri" disabled={!v.numero.trim()} onClick={ir}>Salvar</button></>}>
      <ErroCaixa erro={erro} />
      <div className="form">
        <Campo rotulo="Número"><input className="entrada" value={v.numero} onChange={(e) => setV({ ...v, numero: e.target.value })} /></Campo>
        <Campo rotulo="Data"><input className="entrada" type="date" value={v.data} onChange={(e) => setV({ ...v, data: e.target.value })} /></Campo>
        <Campo rotulo="Documento (PDF ou imagem)" className="largo"><input className="entrada" type="file" accept="application/pdf,image/jpeg,image/png" onChange={(e) => setArq(e.target.files?.[0] || null)} /></Campo>
      </div>
    </Dialogo>
  );
}

function GerarParcelas({ k, lancamentos, fechar, aoGerar }: { k: any; lancamentos: any[]; fechar: () => void; aoGerar: () => void }) {
  const { avisar } = useAvisos();
  const [categoria, setCat] = useState<'contrato' | 'producao'>('contrato');
  const conta = (cat: string) => { const total = cat === 'producao' ? k.producao || 0 : k.valor; const ja = lancamentos.filter((l) => l.tipo === 'receita' && l.categoria === cat && l.status !== 'cancelado').reduce((s, l) => s + l.valor, 0); return { total, jaLancado: ja, resto: Math.max(0, Math.round((total - ja) * 100) / 100) }; };
  const { total, jaLancado, resto } = conta(categoria);
  const [v, setV] = useState({ valor: resto, n: 3, primeiro: addDays(today(), 15), intervalo: 'mensal' });
  const [erro, setErro] = useState<unknown>(null);
  const partes = v.valor > 0 && v.n > 0 ? dividirParcelas(v.valor, v.n) : [];
  const gerar = async () => {
    try { await api.post(`/contratos/${k.id}/parcelas`, { ...v, categoria }); avisar(`${v.n} parcela(s) lançada(s).`); aoGerar(); fechar(); } catch (x) { setErro(x); }
  };
  return (
    <Dialogo titulo={`Parcelas · ${k.numero}`} fechar={fechar} rodape={<><button className="btn btn-sec" onClick={fechar}>Cancelar</button><button className="btn btn-pri" onClick={gerar} disabled={!partes.length}>Gerar {v.n} parcela(s)</button></>}>
      {k.producao > 0 && <div className="seg" role="group" aria-label="O que cobrar">{([['contrato', 'Veiculação'], ['producao', 'Produção']] as const).map(([c, l]) => <button key={c} type="button" aria-pressed={categoria === c} onClick={() => { setCat(c); setV({ ...v, valor: conta(c).resto, n: c === 'producao' ? 1 : 3 }); }}>{l}</button>)}</div>}
      <p className="xs t2">{categoria === 'producao' ? 'Produção' : 'Veiculação'} {money(total)} · já lançado {money(jaLancado)} · <b>restante {money(resto)}</b></p>
      <ErroCaixa erro={erro} />
      <div className="form">
        <Campo rotulo="Valor a parcelar"><input className="entrada" type="number" step="0.01" value={v.valor} onChange={(e) => setV({ ...v, valor: Number(e.target.value) })} /></Campo>
        <Campo rotulo="Nº de parcelas"><input className="entrada" type="number" min={1} max={48} value={v.n} onChange={(e) => setV({ ...v, n: Math.max(1, Number(e.target.value) || 1) })} /></Campo>
        <Campo rotulo="1º vencimento"><input className="entrada" type="date" value={v.primeiro} onChange={(e) => setV({ ...v, primeiro: e.target.value })} /></Campo>
        <Campo rotulo="Intervalo"><select className="entrada" value={v.intervalo} onChange={(e) => setV({ ...v, intervalo: e.target.value })}><option value="mensal">Mensal</option><option value="bissemana">A cada bissemana (14 dias)</option></select></Campo>
      </div>
      {partes.length > 0 && <p className="sm t2">{partes.length} × {money(partes[0])}{partes[partes.length - 1] !== partes[0] ? ` (última ${money(partes[partes.length - 1])})` : ''}</p>}
    </Dialogo>
  );
}

function Cancelar({ k, fechar, aoCancelar }: { k: any; fechar: () => void; aoCancelar: () => void }) {
  const { empresa } = useSessao();
  const { avisar } = useAvisos();
  const [data, setData] = useState(today());
  const [multa, setMulta] = useState(k.status === 'ativo' ? empresa!.config.multaPct : 0);
  const [motivo, setMotivo] = useState('');
  const [erro, setErro] = useState<unknown>(null);
  const sim = useQuery({ queryKey: ['cancelamento', k.id, data, multa], queryFn: () => api.get(`/contratos/${k.id}/cancelamento?data=${data}&multa=${multa}`) });
  const ir = async () => {
    try { await api.post(`/contratos/${k.id}/cancelar`, { data, multaPct: Number(multa), motivo }); avisar('Contrato cancelado.'); aoCancelar(); fechar(); } catch (x) { setErro(x); }
  };
  return (
    <Dialogo titulo={`Cancelar ${k.numero}`} fechar={fechar} rodape={<><button className="btn btn-sec" onClick={fechar}>Voltar</button><button className="btn btn-perigo" onClick={ir}>Cancelar contrato</button></>}>
      <ErroCaixa erro={erro} />
      <div className="form">
        <Campo rotulo="Data do cancelamento"><input className="entrada" type="date" value={data} onChange={(e) => setData(e.target.value)} /></Campo>
        <Campo rotulo="Multa (% do saldo)"><input className="entrada" type="number" min={0} max={100} value={multa} onChange={(e) => setMulta(Number(e.target.value))} /></Campo>
        <Campo rotulo="Motivo" className="largo"><input className="entrada" value={motivo} onChange={(e) => setMotivo(e.target.value)} /></Campo>
      </div>
      {sim.data && (
        <dl className="xs" style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: '8px 12px' }}>
          <dt className="t2">Saldo não veiculado a partir de {fdate(data)}</dt><dd className="mono">{money(sim.data.saldo)}</dd>
          <dt className="t2">Multa ({multa}%)</dt><dd className="mono">{money(sim.data.multa)}</dd>
          <dt className="t2">Parcelas em aberto que serão canceladas</dt><dd className="mono">{sim.data.abertas.length} · {money(sim.data.totalAbertas)}</dd>
        </dl>
      )}
      <p className="sm t2">Reservas futuras são liberadas, campanhas no ar terminam na véspera da data e as colagens pendentes saem do roteiro.</p>
    </Dialogo>
  );
}
