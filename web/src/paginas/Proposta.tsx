import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { fdate, iniciais, ITEM_LBL, linkWhatsApp, money, pct, TIPO_LBL } from '@shared';
import { api } from '../api';
import { Badge, Campo, Carregando, Dialogo, ErroCaixa } from '../ui/base';
import { Icone } from '../ui/icones';
import { MapaProposta } from '../ui/Mapa';

/** Proposta aberta pelo link enviado ao cliente. Não exige conta. */
export default function Proposta({ token }: { token: string }) {
  const url = `/publico/propostas/${encodeURIComponent(token)}`;
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['proposta', token], queryFn: () => api.get(url), retry: false });
  const [acao, setAcao] = useState<'aceitar' | 'recusar' | null>(null);
  const p = q.data;
  useEffect(() => { if (p) document.title = `Proposta ${p.numero} · ${p.empresa.nome}`; }, [p]);
  if (q.isLoading) return <Carregando />;
  if (q.error) return <div className="entrada-tela"><div className="card pp pilha g-150" style={{ maxWidth: 420 }}><h1 className="h-sec">Não foi possível abrir a proposta</h1><p className="t2">{(q.error as Error).message}</p></div></div>;
  const aberta = ['proposta', 'aprovada'].includes(p.status) && !p.aceite;
  const pontos = new Set(p.faces.map((f: any) => f.painelId)).size;
  const contato = p.empresa.telefone && <a className="btn btn-sec" href={linkWhatsApp(p.empresa.telefone, `Olá! Sobre a proposta ${p.numero} (${p.campanha}):`)} target="_blank" rel="noreferrer"><Icone n="whatsapp" />Tirar dúvida</a>;

  return (
    <div style={{ minHeight: '100vh', background: 'var(--c-surface)' }}>
      <header style={{ borderBottom: '1px solid var(--c-line)' }}>
        <div className="linha entre g-150" style={{ maxWidth: 1040, margin: '0 auto', padding: '12px var(--s-300)' }}>
          <div className="linha g-150" style={{ minWidth: 0 }}><span className="logo-mini" style={{ width: 32, height: 32 }}>{iniciais(p.empresa.nome)}</span><span className="trunc" style={{ fontWeight: 600 }}>{p.empresa.nome}</span></div>
          <a className="btn btn-sec btn-sm" href={`/api${url}/pdf`} target="_blank" rel="noreferrer"><Icone n="pdf" />PDF</a>
        </div>
      </header>
      <main className="pilha" style={{ maxWidth: 1040, margin: '0 auto', padding: 'var(--s-500) var(--s-300) 96px', gap: 'var(--s-500)' }}>
        <section className="pilha g-150">
          <span className="t2">Proposta {p.numero} para {p.cliente}</span>
          <h1 style={{ fontSize: 32, lineHeight: '40px', fontWeight: 600, textWrap: 'balance' as any }}>{p.campanha}</h1>
          <div className="linha wrap g-100">
            {p.aceite ? <Badge tom="ok">Aceita por {p.aceite.por} em {new Date(p.aceite.em).toLocaleDateString('pt-BR')}</Badge>
              : p.status === 'ativo' ? <Badge tom="ok">Campanha confirmada</Badge> : p.status === 'encerrado' ? <Badge>Campanha encerrada</Badge>
                : p.recusadoEm ? <Badge>Recusada</Badge> : <Badge tom={p.impedimento ? 'bad' : 'info'}>Válida até {fdate(p.validade)}</Badge>}
            <span className="t2">{pontos} {pontos === 1 ? 'painel' : 'painéis'}{p.vendedor ? ` · atendimento de ${p.vendedor}` : ''}</span>
          </div>
        </section>
        {p.faces.some((f: any) => f.lat != null) && <MapaProposta faces={p.faces} />}
        <section aria-labelledby="h-paineis" className="pilha g-200">
          <h2 id="h-paineis" className="h-sec">Onde a campanha vai aparecer</h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 'var(--s-300)' }}>
            {p.faces.map((f: any, i: number) => (
              <article key={i} className="card pilha" style={{ overflow: 'hidden' }}>
                {f.fotos?.[0] ? <img src={`/api${url}/fotos/${f.fotos[0]}`} alt={`Painel em ${f.endereco}`} loading="lazy" style={{ width: '100%', aspectRatio: '4 / 3', objectFit: 'cover' }} />
                  : <div className="t3 sm" style={{ aspectRatio: '4 / 3', background: 'var(--c-sunken)', display: 'grid', placeItems: 'center' }}>Sem foto do ponto</div>}
                <div className="pilha g-050" style={{ padding: 'var(--s-200)' }}>
                  <span style={{ fontWeight: 600 }}>{f.endereco}</span>
                  <span className="xs t2">{[f.bairro, f.cidade].filter(Boolean).join(' · ')}{f.sentido ? ` · ${f.sentido}` : ''}</span>
                  <span className="xs">{TIPO_LBL[f.tipo]}{f.largura ? ` · ${String(f.largura).replace('.', ',')}×${String(f.altura).replace('.', ',')} m` : ''}{f.iluminado ? ' · iluminado' : ''}{f.tipo === 'led' ? ` · ${f.slots} cota(s)` : ''}</span>
                  <span className="xs" style={{ fontWeight: 500 }}>{fdate(f.ini)} a {fdate(f.fim)}</span>
                  <div className="linha entre" style={{ marginTop: 4 }}><span className="mono t3">{f.codigo}</span>{f.lat != null && <a className="xs" href={`https://www.google.com/maps/search/?api=1&query=${f.lat},${f.lng}`} target="_blank" rel="noreferrer">Ver no mapa</a>}</div>
                </div>
              </article>
            ))}
          </div>
        </section>
        <section aria-labelledby="h-valores" className="card pp pilha g-200" style={{ maxWidth: 640 }}>
          <h2 id="h-valores" className="h-sec">Investimento</h2>
          <dl style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: '10px 16px' }}>
            {p.desconto > 0.01 && <><dt className="t2">Veiculação, preço de tabela</dt><dd className="mono dir t2" style={{ textDecoration: 'line-through' }}>{money(p.tabela)}</dd></>}
            <dt>Veiculação{p.desconto > 0.01 ? ` (${pct(p.desconto)} de desconto)` : ''}</dt><dd className="mono dir">{money(p.valor)}</dd>
            {p.itens.map((i: any) => <div key={i.id} style={{ display: 'contents' }}><dt className="t2">{ITEM_LBL[i.tipo]}{i.descricao ? ` · ${i.descricao}` : ''}{i.quantidade !== 1 ? ` (${String(i.quantidade).replace('.', ',')}×)` : ''}</dt><dd className="mono dir">{money(i.quantidade * i.valorUnitario)}</dd></div>)}
          </dl>
          <div className="linha entre" style={{ borderTop: '1px solid var(--c-line)', paddingTop: 'var(--s-200)' }}><span style={{ fontWeight: 600 }}>Total</span><span className="num">{money(p.total)}</span></div>
          {p.condicoes && <div className="pilha g-050"><span className="h-card">Condições</span><p className="t2" style={{ whiteSpace: 'pre-wrap' }}>{p.condicoes}</p></div>}
        </section>
        {p.aceite && p.status !== 'encerrado' && <div className="aviso-linha ok"><Icone n="check" /><div><b>Proposta aceita.</b> As faces estão reservadas. {p.vendedor || 'A equipe comercial'} vai entrar em contato com os próximos passos.</div></div>}
        {aberta && (p.impedimento ? <div className="aviso-linha warn"><Icone n="alerta" /><div>{p.impedimento}</div></div> : (
          <div className="linha wrap g-150">
            <button className="btn btn-pri btn-lg" onClick={() => setAcao('aceitar')}>Aceitar proposta</button>
            {contato}
            {p.status === 'proposta' && !p.recusadoEm && <button className="btn btn-txt" onClick={() => setAcao('recusar')}>Não tenho interesse</button>}
          </div>
        ))}
        {(!aberta || p.impedimento) && contato && <div>{contato}</div>}
        <p className="sm t2" style={{ borderTop: '1px solid var(--c-line)', paddingTop: 'var(--s-300)' }}>{[p.empresa.nome, p.empresa.cnpj && `CNPJ ${p.empresa.cnpj}`, p.empresa.telefone, p.empresa.email].filter(Boolean).join(' · ')}</p>
      </main>
      {acao && <Responder p={p} url={url} acao={acao} fechar={() => setAcao(null)} feito={() => { setAcao(null); qc.invalidateQueries({ queryKey: ['proposta', token] }); window.scrollTo({ top: 0 }); }} />}
    </div>
  );
}

function Responder({ p, url, acao, fechar, feito }: { p: any; url: string; acao: 'aceitar' | 'recusar'; fechar: () => void; feito: () => void }) {
  const [v, setV] = useState({ nome: '', documento: '', piAgencia: '', motivo: '', concordo: false });
  const [erro, setErro] = useState<unknown>(null);
  const [indo, setIndo] = useState(false);
  const ir = async () => {
    setIndo(true); setErro(null);
    try {
      await api.post(`${url}/${acao}`, acao === 'aceitar' ? { nome: v.nome, documento: v.documento, piAgencia: v.piAgencia, concordo: v.concordo } : { motivo: v.motivo });
      feito();
    } catch (x) { setErro(x); } finally { setIndo(false); }
  };
  if (acao === 'recusar') return (
    <Dialogo titulo="Recusar a proposta?" fechar={fechar} rodape={<><button className="btn btn-sec" onClick={fechar}>Voltar</button><button className="btn btn-perigo" disabled={indo} onClick={ir}>Recusar</button></>}>
      <ErroCaixa erro={erro} />
      <Campo rotulo="Conte o motivo, se quiser"><textarea className="entrada" value={v.motivo} onChange={(e) => setV({ ...v, motivo: e.target.value })} /></Campo>
    </Dialogo>
  );
  return (
    <Dialogo titulo="Aceitar a proposta" fechar={fechar} rodape={<><button className="btn btn-sec" onClick={fechar}>Voltar</button><button className="btn btn-pri" disabled={indo || !v.concordo || v.nome.trim().length < 3 || v.documento.trim().length < 5} onClick={ir}>{indo ? 'Enviando…' : 'Confirmar aceite'}</button></>}>
      <p className="t2">{p.campanha} · <b>{money(p.total)}</b></p>
      <ErroCaixa erro={erro} />
      <div className="form">
        <Campo rotulo="Seu nome completo" className="largo"><input className="entrada" autoComplete="name" value={v.nome} onChange={(e) => setV({ ...v, nome: e.target.value })} /></Campo>
        <Campo rotulo="CPF ou CNPJ"><input className="entrada" inputMode="numeric" value={v.documento} onChange={(e) => setV({ ...v, documento: e.target.value })} /></Campo>
        <Campo rotulo="Nº do seu PI (opcional)"><input className="entrada" value={v.piAgencia} onChange={(e) => setV({ ...v, piAgencia: e.target.value })} /></Campo>
      </div>
      <label className="check"><input type="checkbox" checked={v.concordo} onChange={(e) => setV({ ...v, concordo: e.target.checked })} />Aceito os painéis, períodos, valores e condições desta proposta em nome de {p.cliente}.</label>
      <p className="sm t2">Registramos seu nome, documento, data e endereço de internet como comprovante do aceite.</p>
    </Dialogo>
  );
}
