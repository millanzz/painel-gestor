import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { decodificarTexto, DIAS_L, fdate, FOTO_SIT, OS_LBL, OS_ST, OS_TIPOS, today, VERIFICACAO } from '@shared';
import { api, urlArquivo } from '../api';
import { descartar, enviar as enviarFila, guardar, posicao, semConexao, useFila, type FotoFila, type Posicao } from '../fila';
import { useSessao } from '../sessao';
import { Abas, Badge, Cabecalho, Campo as Campo_, Carregando, Dialogo, ErroCaixa, Etiqueta, useAvisos, Vazio } from '../ui/base';
import { FormGaveta } from '../ui/formulario';
import { Icone } from '../ui/icones';

type Aba = 'hoje' | 'os' | 'fotos' | 'led';

const rota = (o: any) => o.lat != null ? `https://www.google.com/maps/dir/?api=1&destination=${o.lat},${o.lng}` : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${o.endereco}, ${o.cidade}`)}`;

export default function Campo() {
  const { sessao, edita } = useSessao();
  const [aba, setAba] = useState<Aba>('hoje');
  const [formOS, setFormOS] = useState<any>(null);
  const paineis = useQuery({ queryKey: ['paineis'], queryFn: () => api.get<any[]>('/paineis'), enabled: !!formOS });
  const equipe = useQuery({ queryKey: ['equipe'], queryFn: () => api.get<any[]>('/empresa/equipe'), enabled: !!formOS });
  const hoje = new Date();
  return (
    <>
      <Cabecalho titulo="Campo" sub={`${DIAS_L[hoje.getDay()]}, ${fdate(today()).slice(0, 5)} · ${sessao?.usuario.nome.split(' ')[0]}`}
        acoes={edita('os') && <button className="btn btn-sec" onClick={() => setFormOS({ tipo: 'vistoria', status: 'aberta', prazo: today() })}><Icone n="mais" />Nova ordem</button>} />
      <Abas valor={aba} onChange={setAba} opcoes={[['hoje', 'Roteiro de hoje'], ['os', 'Todas as ordens'], ['fotos', 'Fotos enviadas'], ['led', 'Exibições do LED']]} />
      {aba === 'hoje' && <Roteiro abrir={setFormOS} />}
      {aba === 'os' && <TodasOS abrir={setFormOS} />}
      {aba === 'fotos' && <Fotos />}
      {aba === 'led' && <Exibicoes />}
      {formOS && (
        <FormGaveta titulo={formOS.id ? `${OS_LBL[formOS.tipo]} · ${formOS.painelCodigo}` : 'Nova ordem de serviço'} rota="/os" registro={formOS.id ? formOS : null} padrao={formOS}
          fechar={() => setFormOS(null)} invalidar={['roteiro', 'inicio', 'lancamentos']} podeExcluir={edita('os')} somenteLeitura={!edita('os')}
          campos={[
            { k: 'painelId', rotulo: 'Face', tipo: 'select', obrig: true, opcoes: (paineis.data || []).map((p) => [p.id, `${p.codigo} · ${p.endereco}`]), desabilitado: !!formOS.reservaId },
            { k: 'tipo', rotulo: 'Serviço', tipo: 'select', obrig: true, opcoes: OS_TIPOS.map(([a, b]) => [a, b]) },
            { k: 'prazo', rotulo: 'Prazo', tipo: 'data' },
            { k: 'status', rotulo: 'Situação', tipo: 'select', obrig: true, opcoes: Object.entries(OS_ST).map(([a, [b]]) => [a, b]) },
            { k: 'membroId', rotulo: 'Quem faz', tipo: 'select', opcoes: (equipe.data || []).map((m) => [m.id, m.nome]) },
            { k: 'responsavel', rotulo: 'Equipe ou fornecedor' },
            { k: 'custo', rotulo: 'Custo (R$)', tipo: 'dinheiro', ajuda: 'Ao concluir, vira despesa de manutenção da face.' },
            { k: 'descricao', rotulo: 'Descrição', tipo: 'area', largo: true },
          ]} />
      )}
    </>
  );
}

function Roteiro({ abrir }: { abrir: (o: any) => void }) {
  const { edita, sessao } = useSessao();
  const qc = useQueryClient();
  const { avisar } = useAvisos();
  const atualizar = () => ['roteiro', 'fotos', 'os', 'inicio'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
  const fila = useFila(sessao?.membroId, (n) => { avisar(`${n} foto(s) enviada(s).`); atualizar(); });
  const pos = useRef<Promise<Posicao>>(Promise.resolve(null));
  const q = useQuery({ queryKey: ['roteiro'], queryFn: () => api.get<any[]>('/campo/roteiro') });
  const [foto, setFoto] = useState<{ os: any; resultado?: any; enviando?: boolean } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  if (q.isLoading) return <Carregando />;
  const itens = q.data || [];
  const naFila = new Set(fila.map((f) => f.osId));
  const pendente = (o: any) => o.status !== 'concluida' && o.status !== 'conferencia' && !naFila.has(o.id);
  const feitas = itens.filter((o) => !pendente(o)).length;
  const proxima = itens.find(pendente);
  const exigeFoto = (o: any) => sessao?.perfil !== 'admin' && ['colagem', 'conteudo'].includes(o.tipo) && o.reservaId;

  const alternar = async (o: any) => {
    if (exigeFoto(o) && o.status !== 'concluida') return tirarFoto(o);
    try {
      await api.patch(`/os/${o.id}`, { status: o.status === 'concluida' ? 'aberta' : 'concluida' });
      qc.invalidateQueries({ queryKey: ['roteiro'] }); qc.invalidateQueries({ queryKey: ['inicio'] });
    } catch (x) { avisar((x as Error).message, true); }
  };
  // Pede a localização junto com a câmera: a posição que vale é a de quando a foto é tirada.
  const tirarFoto = (o: any) => { setFoto({ os: o }); pos.current = posicao(); setTimeout(() => input.current?.click(), 0); };
  const enviarFoto = async (arq?: File) => {
    if (!arq || !foto) return;
    const os = foto.os;
    setFoto({ os, enviando: true });
    const antes = await pos.current;
    const p = antes && antes.precisao <= 50 ? antes : (await posicao()) || antes;
    const item: FotoFila = {
      id: crypto.randomUUID(), membroId: sessao!.membroId!, painelId: os.painelId, osId: os.id, rotulo: `${OS_LBL[os.tipo]} · ${os.endereco}`, arquivo: arq, nome: arq.name || 'foto.jpg',
      tipo: os.tipo === 'retirada' ? 'retirada' : os.tipo === 'vistoria' ? 'vistoria' : 'colagem', capturadaEm: new Date().toISOString(), ...(p || {}),
    };
    // Guarda antes de enviar: se a internet cair ou o app fechar, a foto não se perde.
    const guardada = await guardar(item).then(() => true, () => false);
    try {
      const r = await enviarFila(item);
      setFoto({ os, resultado: { ...r, url: URL.createObjectURL(arq) } });
      atualizar();
    } catch (x) {
      if (guardada && semConexao(x)) { avisar('Sem internet: a foto ficou guardada e sobe sozinha quando voltar.'); setFoto(null); }
      else { await descartar(item.id).catch(() => {}); avisar((x as Error).message, true); setFoto(null); }
    }
    if (input.current) input.current.value = '';
  };
  const tag = (o: any) => {
    if (naFila.has(o.id)) return <Badge tom="info">Na fila</Badge>;
    if (o.status === 'conferencia') return <Badge tom="warn">Em conferência</Badge>;
    if (o.status === 'concluida') return null;
    if (o.fotoRecusada) return <Badge tom="bad">Refazer foto</Badge>;
    if (o.prazo && o.prazo < today()) return <Badge tom="bad">Atrasada</Badge>;
    if (o.prazo && o.prazo > today()) return <Badge tom="warn">Até {fdate(o.prazo).slice(0, 5)}</Badge>;
    return null;
  };

  return (
    <div className="miolo" style={{ maxWidth: 720 }}>
      <input ref={input} type="file" accept="image/*" capture="environment" hidden onChange={(e) => enviarFoto(e.target.files?.[0])} />
      <div className="pilha g-100">
        <span className="h-big">{feitas} de {itens.length} feitas</span>
        <div className="barra" aria-hidden="true"><i style={{ width: `${itens.length ? (feitas / itens.length) * 100 : 0}%` }} /></div>
      </div>
      {fila.length > 0 && (
        <div className={`aviso-linha ${fila.some((f) => f.erro) ? 'bad' : 'info'}`}><Icone n="upload" />
          <div className="pilha g-100 flex1"><b>{fila.length} foto(s) guardada(s) neste aparelho</b>
            {fila.map((f) => <div key={f.id} className="linha entre g-100"><span>{f.rotulo}{f.erro ? `: ${f.erro}` : ''}</span>{f.erro && <button className="btn btn-txt btn-sm" onClick={() => descartar(f.id)}>Descartar</button>}</div>)}
            {!fila.every((f) => f.erro) && <span>Sobem sozinhas quando houver internet. Não limpe os dados do navegador.</span>}</div></div>
      )}
      {proxima && (
        <section className="card p pilha g-150" aria-labelledby="h-next">
          <div className="pilha g-025">
            <h2 id="h-next" className="sm brand-t" style={{ fontWeight: 600 }}>Próxima parada</h2>
            <span style={{ fontSize: 18, lineHeight: '24px', fontWeight: 600 }}>{proxima.endereco}</span>
            <span className="t2">{proxima.cidade} · <span className="mono">{proxima.painelCodigo}</span></span>
          </div>
          <div style={{ padding: 12, borderRadius: 8, background: 'var(--c-sunken)' }}>
            <b style={{ fontWeight: 600 }}>{OS_LBL[proxima.tipo]}</b>{proxima.campanha ? ` · ${proxima.campanha}` : ''}
            {proxima.descricao && <div className="sm t2">{proxima.descricao}</div>}
            {proxima.fotoRecusada && <div className="sm bad-t" style={{ marginTop: 4 }}>A última foto foi recusada: {proxima.fotoRecusada}</div>}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
            <a className="btn btn-sec btn-lg" href={rota(proxima)} target="_blank" rel="noreferrer"><Icone n="rota" t={18} />Rota</a>
            {edita('comprovacoes') && <button className="btn btn-pri btn-lg" onClick={() => tirarFoto(proxima)}><Icone n="camera" t={18} />Tirar foto</button>}
          </div>
        </section>
      )}
      <section className="pilha g-100" aria-labelledby="h-rot">
        <h2 id="h-rot" className="h-sec">Roteiro</h2>
        <ul className="card lista">
          {itens.length ? itens.map((o) => {
            const feita = !pendente(o);
            return (
              <li key={o.id} className="li" style={{ minHeight: 64, flexWrap: 'nowrap' }}>
                <button onClick={() => edita('os') && alternar(o)} aria-pressed={feita} aria-label={`Marcar ${OS_LBL[o.tipo]} ${o.painelCodigo} como feita`}
                  style={{ width: 44, height: 44, margin: -8, flex: 'none', border: 0, background: 'none', display: 'grid', placeItems: 'center' }}>
                  <span style={{ width: 26, height: 26, borderRadius: '50%', display: 'grid', placeItems: 'center', color: '#fff', background: feita ? 'var(--c-brand)' : '#fff', boxShadow: feita ? 'none' : 'inset 0 0 0 1.5px #CDD1D6' }}>
                    {feita && <Icone n="check" t={14} largura={3} />}
                  </span>
                </button>
                <button className="flex1 pilha" onClick={() => abrir(o)} style={{ border: 0, background: 'none', textAlign: 'left', padding: 0, opacity: feita ? 0.5 : 1 }}>
                  <span style={{ fontWeight: 500, textDecoration: feita ? 'line-through' : 'none' }}>{OS_LBL[o.tipo]} · {o.endereco}</span>
                  <span className="sm t2"><span className="mono" style={{ fontSize: 12 }}>{o.painelCodigo}</span> · {o.campanha || o.descricao}</span>
                </button>
                {tag(o)}
                {!feita && edita('comprovacoes') && <button className="icone-btn" aria-label="Tirar foto" onClick={() => tirarFoto(o)}><Icone n="camera" /></button>}
              </li>
            );
          }) : <Vazio titulo="Nada para hoje" texto="Colagens e retiradas aparecem aqui quando um PI é emitido." />}
        </ul>
      </section>
      {foto && (foto.enviando || foto.resultado) && (
        <Dialogo titulo={foto.enviando ? 'Enviando foto…' : foto.resultado.situacao === 'aprovada' ? 'Foto conferida' : 'Foto enviada para conferência'} fechar={() => setFoto(null)} rodape={!foto.enviando && <>
          <button className="btn btn-sec" onClick={() => tirarFoto(foto.os)}>Refazer</button>
          <button className="btn btn-pri" onClick={() => setFoto(null)}>Concluir</button>
        </>}>
          {foto.enviando ? <p className="t2">Conferindo o local da foto…</p> : <>
            <img src={foto.resultado.url} alt="Foto enviada" style={{ borderRadius: 12, maxHeight: 360, objectFit: 'cover' }} />
            <Resultado f={foto.resultado} />
          </>}
        </Dialogo>
      )}
    </div>
  );
}

function Resultado({ f }: { f: any }) {
  const v = VERIFICACAO[f.verificacao];
  const tom = v[1] === 'ok' ? 'ok' : v[1] === 'bad' ? 'bad' : 'warn';
  const texto = f.verificacao === 'ok' ? `A ${f.distanciaM} m do painel. O cliente verá esta foto no portal.`
    : f.verificacao === 'longe' ? `A foto foi tirada a ${f.distanciaM >= 1000 ? (f.distanciaM / 1000).toFixed(1) + ' km' : f.distanciaM + ' m'} do ponto. Confira se é o painel certo; o escritório vai conferir a foto.`
      : f.verificacao === 'sem_gps' ? 'Não conseguimos a localização. Permita o acesso à localização neste site para as próximas; o escritório vai conferir esta foto.' : 'O ponto não tem coordenadas cadastradas; o escritório vai conferir a foto.';
  return (
    <div className={`aviso-linha ${tom}`}>
      <Icone n={tom === 'ok' ? 'check' : 'alerta'} />
      <div><b>{v[0]}</b><div>{texto}</div></div>
    </div>
  );
}

function TodasOS({ abrir }: { abrir: (o: any) => void }) {
  const [sit, setSit] = useState<'abertas' | 'atrasadas' | ''>('abertas');
  const q = useQuery({ queryKey: ['os', sit], queryFn: () => api.get<any[]>(`/os${sit ? `?situacao=${sit}` : ''}`) });
  return (
    <div className="miolo">
      <div className="seg" role="group" aria-label="Situação">
        {([['abertas', 'Abertas'], ['atrasadas', 'Atrasadas'], ['', 'Todas']] as const).map(([v, l]) => <button key={v} aria-pressed={sit === v} onClick={() => setSit(v)}>{l}</button>)}
      </div>
      {q.isLoading ? <Carregando /> : (
        <div className="card tabela-wrap">
          {(q.data || []).length ? (
            <table className="tabela">
              <thead><tr><th>Serviço</th><th>Face</th><th className="esconde-movel">Responsável</th><th>Prazo</th><th>Situação</th></tr></thead>
              <tbody>{q.data!.map((o) => (
                <tr key={o.id} className="clicavel" onClick={() => abrir(o)}>
                  <td>{OS_LBL[o.tipo]}<div className="sm t3 trunc" style={{ maxWidth: 280 }}>{o.campanha || o.descricao}</div></td>
                  <td><span className="mono">{o.painelCodigo}</span><div className="sm t3">{o.cidade}</div></td>
                  <td className="esconde-movel xs">{o.membroNome || o.responsavel || '—'}</td>
                  <td className={['aberta', 'andamento'].includes(o.status) && o.prazo < today() ? 'bad-t' : ''}>{fdate(o.prazo)}</td>
                  <td><Etiqueta par={OS_ST[o.status]} /></td>
                </tr>
              ))}</tbody>
            </table>
          ) : <Vazio titulo="Nenhuma ordem aqui" />}
        </div>
      )}
    </div>
  );
}

/** Situação da foto e, para quem confere, os botões de aprovar e recusar. */
export function ConferirFoto({ f }: { f: any }) {
  const { sessao } = useSessao();
  const qc = useQueryClient();
  const { avisar } = useAvisos();
  const [recusar, setRecusar] = useState<string | null>(null);
  const ir = async (aprovar: boolean, motivo = '') => {
    try { await api.post(`/campo/fotos/${f.id}/conferir`, { aprovar, motivo }); avisar(aprovar ? 'Foto aprovada. O cliente já vê no portal.' : 'Foto recusada. O serviço voltou para o roteiro.'); setRecusar(null); ['fotos', 'contrato', 'inicio', 'os', 'roteiro'].forEach((k) => qc.invalidateQueries({ queryKey: [k] })); }
    catch (x) { avisar((x as Error).message, true); }
  };
  if (f.situacao === 'aprovada') return f.conferidoPor ? <span className="sm t2">Conferida por {f.conferidoPor}</span> : null;
  return (
    <div className="pilha g-050" style={{ marginTop: 4 }}>
      <span><Etiqueta par={FOTO_SIT[f.situacao]} /></span>
      {f.situacao === 'recusada' && f.motivo && <span className="sm t2">{f.motivo}</span>}
      {f.situacao === 'pendente' && ['admin', 'comercial'].includes(sessao?.perfil || '') && (
        <div className="linha g-100"><button className="btn btn-pri btn-sm" onClick={() => ir(true)}>Aprovar</button><button className="btn btn-sec btn-sm" onClick={() => setRecusar('')}>Recusar</button></div>
      )}
      {recusar !== null && (
        <Dialogo titulo="Recusar a foto" fechar={() => setRecusar(null)} rodape={<><button className="btn btn-sec" onClick={() => setRecusar(null)}>Voltar</button><button className="btn btn-perigo" disabled={!recusar.trim()} onClick={() => ir(false, recusar)}>Recusar</button></>}>
          <Campo_ rotulo="O que a equipe precisa refazer?"><input className="entrada" autoFocus value={recusar} onChange={(e) => setRecusar(e.target.value)} placeholder="Ex.: a foto é do painel vizinho" /></Campo_>
        </Dialogo>
      )}
    </div>
  );
}

/** Importa o relatório do player de LED. */
function Exibicoes() {
  const { edita } = useSessao();
  const qc = useQueryClient();
  const { avisar } = useAvisos();
  const [texto, setTexto] = useState('');
  const [previa, setPrevia] = useState<any>(null);
  const [erro, setErro] = useState<unknown>(null);
  const ir = async (simular: boolean) => {
    setErro(null);
    try {
      const r = await api.post(`/exibicoes/importar${simular ? '?simular=1' : ''}`, { texto });
      if (simular) return setPrevia(r);
      avisar(`${r.dias} dia(s) de exibição registrados.`); setPrevia(null); setTexto(''); qc.invalidateQueries({ queryKey: ['contrato'] });
    } catch (x) { setErro(x); }
  };
  if (!edita('comprovacoes')) return <div className="miolo"><Vazio titulo="Seu perfil não importa exibições" /></div>;
  return (
    <div className="miolo" style={{ maxWidth: 800 }}>
      <p className="t2">Exporte o relatório do player do LED em CSV e importe aqui. O contrato, o portal do cliente e o relatório de veiculação passam a mostrar quanto foi exibido do que foi contratado.</p>
      <p className="xs t2">Colunas: Data, Face, Campanha (ou número do contrato) e Exibições. Se cada linha for uma exibição, a última coluna não é necessária. Importar o mesmo dia de novo substitui o número.</p>
      <div className="linha wrap g-100">
        <label className="btn btn-sec"><Icone n="upload" />Escolher arquivo CSV<input type="file" accept=".csv,.txt" hidden onChange={async (e) => { const f = e.target.files?.[0]; if (f) { setTexto(decodificarTexto(await f.arrayBuffer())); setPrevia(null); } e.target.value = ''; }} /></label>
      </div>
      <textarea className="entrada mono" style={{ minHeight: 140, fontSize: 12 }} value={texto} onChange={(e) => { setTexto(e.target.value); setPrevia(null); }} placeholder={'Data;Face;Campanha;Exibições\n01/03/2027;P-008;Feirão de Seminovos;1080'} />
      <ErroCaixa erro={erro} />
      {previa && <div className={`aviso-linha ${previa.nErros ? 'warn' : 'ok'}`}><Icone n={previa.nErros ? 'alerta' : 'check'} /><div><b>{previa.dias} dia(s) e {previa.insercoes.toLocaleString('pt-BR')} exibições reconhecidos.</b>{previa.nErros > 0 && <div>{previa.nErros} linha(s) de fora: {previa.erros.slice(0, 5).map((e: any) => `linha ${e.linha}, ${e.erro}`).join('; ')}.</div>}</div></div>}
      <div className="linha g-100"><button className="btn btn-sec" disabled={!texto.trim()} onClick={() => ir(true)}>Conferir</button>{previa?.dias > 0 && <button className="btn btn-pri" onClick={() => ir(false)}>Importar</button>}</div>
    </div>
  );
}

function Fotos() {
  const q = useQuery({ queryKey: ['fotos'], queryFn: () => api.get<any[]>('/campo/fotos') });
  if (q.isLoading) return <Carregando />;
  return (
    <div className="miolo largo">
      {(q.data || []).length ? (
        <div className="fotos">
          {q.data!.map((f) => (
            <figure key={f.id} className="pilha g-100">
              <a className="foto" href={urlArquivo(f.arquivoId)} target="_blank" rel="noreferrer"><img src={urlArquivo(f.arquivoId)} alt={`Foto ${f.painelCodigo}`} loading="lazy" /></a>
              <figcaption className="pilha"><span style={{ fontWeight: 500 }}>{f.endereco}</span><span className="sm t2"><span className="mono">{f.painelCodigo}</span> · {fdate(f.data)} · {f.membroNome || ''}</span>
                <span className={`sm ${f.verificacao === 'ok' ? 'ok-t' : 'warn-t'}`}>{VERIFICACAO[f.verificacao][0]}{f.distanciaM != null ? ` · ${f.distanciaM} m` : ''}</span>
                <ConferirFoto f={f} /></figcaption>
            </figure>
          ))}
        </div>
      ) : <Vazio titulo="Nenhuma foto ainda" />}
    </div>
  );
}
