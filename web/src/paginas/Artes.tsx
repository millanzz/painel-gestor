import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ARTE_LBL, ARTE_ST, daysIncl, fdate, today } from '@shared';
import { api, urlArquivo } from '../api';
import { useSessao } from '../sessao';
import { Badge, Cabecalho, Carregando, Seg, useAvisos, Vazio } from '../ui/base';
import { FormGaveta } from '../ui/formulario';
import { Icone } from '../ui/icones';
import { ACEITA_ARTE, ResponderArte, VerArte } from '../ui/Arte';

export default function Artes() {
  const { edita } = useSessao();
  const [sit, setSit] = useState<'abertas' | 'todas'>('abertas');
  const [aberta, setAberta] = useState<any>(null);
  const q = useQuery({ queryKey: ['artes', sit], queryFn: () => api.get<any[]>(`/artes${sit === 'abertas' ? '?situacao=abertas' : ''}`) });
  const situacao = (a: any) => {
    if (a.status === 'recebido') return <Badge tom="ok">Material recebido</Badge>;
    if (a.status === 'aprovacao' && a.aguarda === 'exibidora') return <Badge tom="warn">Conferir arte do cliente</Badge>;
    if (a.ini && a.ini <= today()) return <Badge tom="bad">Colagem já começou</Badge>;
    if (a.prazo && a.prazo < today()) return <Badge tom="bad">Prazo vencido</Badge>;
    if (a.ini && daysIncl(today(), a.ini) <= 4) return <Badge tom="warn">Colagem em {daysIncl(today(), a.ini) - 1}d</Badge>;
    if (a.status === 'aprovacao' && a.aguarda === 'cliente') return <Badge tom="info">Cliente aprovando</Badge>;
    return <Badge tom="info">{ARTE_LBL[a.status]}</Badge>;
  };
  return (
    <>
      <Cabecalho titulo="Material" sub="Arte, gráfica e entrega do material de cada campanha" />
      <div className="miolo">
        <Seg rotulo="Situação" valor={sit} onChange={setSit} opcoes={[['abertas', 'Pendentes'], ['todas', 'Todas']]} />
        {q.isLoading ? <Carregando /> : (
          <div className="card tabela-wrap">
            {(q.data || []).length ? (
              <table className="tabela">
                <thead><tr><th>Campanha</th><th className="esconde-movel">Material</th><th>Entregar até</th><th className="esconde-movel">Colagem</th><th>Situação</th></tr></thead>
                <tbody>{q.data!.map((a) => (
                  <tr key={a.id} className="clicavel" onClick={() => setAberta(a)}>
                    <td><span style={{ fontWeight: 500 }}>{a.campanha}</span><div className="sm t3"><span className="mono" style={{ fontSize: 12 }}>{a.contratoNumero}</span> · {a.clienteNome}</div></td>
                    <td className="esconde-movel xs">{a.necessario}{a.grafica && <div className="sm t3">{a.grafica}{a.previsao ? ` · previsão ${fdate(a.previsao)}` : ''}</div>}</td>
                    <td>{fdate(a.prazo)}</td>
                    <td className="esconde-movel">{fdate(a.ini)}</td>
                    <td>{situacao(a)}</td>
                  </tr>
                ))}</tbody>
              </table>
            ) : <Vazio titulo="Nenhum material pendente" texto="O acompanhamento é criado quando uma proposta é aprovada." />}
          </div>
        )}
      </div>
      {aberta && (
        <FormGaveta titulo={`Material · ${aberta.campanha}`} rota="/artes" registro={aberta} fechar={() => setAberta(null)} somenteLeitura={!edita('artes')} invalidar={['inicio', 'contrato']}
          campos={[
            { k: 'status', rotulo: 'Etapa', tipo: 'select', obrig: true, opcoes: ARTE_ST.map(([a, b]) => [a, b]), largo: true },
            { k: 'necessario', rotulo: 'Material necessário', largo: true },
            { k: 'prazo', rotulo: 'Entregar até', tipo: 'data' },
            { k: 'grafica', rotulo: 'Gráfica' },
            { k: 'previsao', rotulo: 'Previsão da gráfica', tipo: 'data' },
            { k: 'recebidoEm', rotulo: 'Recebido em', tipo: 'data' },
            { k: 'recebido', rotulo: 'O que chegou', largo: true, ajuda: 'Ex.: 70 folhas, 1 lona, vídeo de 10 s' },
            { k: 'obs', rotulo: 'Observações', tipo: 'area', largo: true },
          ]}
          extra={<ArquivoArte a={aberta} />} />
      )}
    </>
  );
}

function ArquivoArte({ a: inicial }: { a: any }) {
  const { edita } = useSessao();
  const qc = useQueryClient();
  const { avisar } = useAvisos();
  const [a, setA] = useState<any>(inicial);
  const feito = (r: any, msg: string) => { setA(r); ['artes', 'contrato', 'inicio'].forEach((k) => qc.invalidateQueries({ queryKey: [k] })); avisar(msg); };
  const enviar = async (f?: File) => {
    if (!f) return;
    try { feito(await api.enviar(`/artes/${a.id}/arquivo`, { arquivo: f }), 'Arte enviada. O cliente já pode aprovar no portal.'); } catch (x) { avisar((x as Error).message, true); }
  };
  const responder = async (aprovar: boolean, comentario: string) => {
    try { feito(await api.post(`/artes/${a.id}/responder`, { aprovar, comentario }), aprovar ? 'Arte aprovada.' : 'Pedido de ajuste enviado ao cliente.'); } catch (x) { avisar((x as Error).message, true); }
  };
  return (
    <div className="pilha g-150">
      <div className="linha entre"><span className="h-card">Arte</span><Link to={`/contratos/${a.contratoId}`} className="xs">Abrir contrato</Link></div>
      {a.arquivoId ? <VerArte id={a.arquivoId} mime={a.arquivoMime} nome={a.nomeArquivo} /> : <p className="xs t2">Nenhuma arte ainda. O cliente também pode enviar pelo portal.</p>}
      {a.ajuste && <div className="aviso-linha warn"><Icone n="alerta" /><div><b>{a.aguarda === 'cliente' ? 'Ajuste pedido ao cliente' : 'O cliente pediu ajuste'}:</b> {a.ajuste}</div></div>}
      {a.status === 'aprovacao' && a.aguarda === 'cliente' && <p className="xs t2">Esperando o cliente aprovar no portal.</p>}
      {a.aprovadaPor && <p className="xs ok-t">Aprovada por {a.aprovadaPor} em {new Date(a.aprovadaEm).toLocaleDateString('pt-BR')}.</p>}
      {edita('artes') && a.status === 'aprovacao' && a.arquivoId && a.aguarda !== 'cliente' && <ResponderArte responder={responder} />}
      {edita('artes') && <label className="btn btn-sec btn-sm" style={{ alignSelf: 'flex-start' }}><Icone n="upload" />{a.arquivoId ? 'Enviar nova versão' : 'Enviar arte (imagem, PDF ou vídeo)'}<input type="file" accept={ACEITA_ARTE} hidden onChange={(e) => { enviar(e.target.files?.[0]); e.target.value = ''; }} /></label>}
      {a.versoes?.length > 1 && (
        <details><summary className="xs" style={{ cursor: 'pointer' }}>{a.versoes.length} versões</summary>
          <ul className="pilha g-050 xs" style={{ marginTop: 8 }}>{a.versoes.map((v: any) => <li key={v.id}><a href={urlArquivo(v.arquivoId)} target="_blank" rel="noreferrer">{v.nome}</a> <span className="t2">· {v.enviadoPor || (v.origem === 'cliente' ? 'cliente' : 'equipe')}, {new Date(v.criadoEm).toLocaleDateString('pt-BR')}</span></li>)}</ul>
        </details>
      )}
    </div>
  );
}
