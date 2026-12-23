import { useState } from 'react';
import { urlArquivo } from '../api';
import { Campo, Dialogo } from './base';
import { Icone } from './icones';

export const ACEITA_ARTE = 'image/jpeg,image/png,image/webp,application/pdf,video/mp4,video/quicktime,video/webm';

/** Mostra a arte conforme o tipo: imagem, vídeo ou PDF. */
export function VerArte({ id, mime, nome }: { id: string; mime?: string | null; nome?: string | null }) {
  if (mime?.startsWith('video/')) return <video src={urlArquivo(id)} controls playsInline preload="metadata" style={{ width: '100%', maxHeight: 280, borderRadius: 12, background: '#000' }} />;
  if (mime === 'application/pdf') return <a className="card p linha g-150" href={urlArquivo(id)} target="_blank" rel="noreferrer"><Icone n="pdf" t={24} /><span className="trunc">{nome || 'Abrir PDF'}</span></a>;
  return <a className="foto" href={urlArquivo(id)} target="_blank" rel="noreferrer" style={{ aspectRatio: '3 / 1' }}><img src={urlArquivo(id)} alt={nome || 'Arte da campanha'} style={{ objectFit: 'contain' }} /></a>;
}

/** Aprovar ou pedir ajuste, igual para a exibidora e para o cliente. */
export function ResponderArte({ responder }: { responder: (aprovar: boolean, comentario: string) => Promise<void> }) {
  const [ajuste, setAjuste] = useState<string | null>(null);
  const [indo, setIndo] = useState(false);
  const ir = async (a: boolean, c = '') => { setIndo(true); try { await responder(a, c); setAjuste(null); } finally { setIndo(false); } };
  return (
    <div className="linha wrap g-100">
      <button type="button" className="btn btn-pri btn-sm" disabled={indo} onClick={() => ir(true)}>Aprovar arte</button>
      <button type="button" className="btn btn-sec btn-sm" disabled={indo} onClick={() => setAjuste('')}>Pedir ajuste</button>
      {ajuste !== null && (
        <Dialogo titulo="Pedir ajuste na arte" fechar={() => setAjuste(null)} rodape={<><button type="button" className="btn btn-sec" onClick={() => setAjuste(null)}>Voltar</button><button type="button" className="btn btn-pri" disabled={!ajuste.trim() || indo} onClick={() => ir(false, ajuste)}>Enviar pedido</button></>}>
          <Campo rotulo="O que precisa mudar?"><textarea className="entrada" autoFocus value={ajuste} onChange={(e) => setAjuste(e.target.value)} /></Campo>
        </Dialogo>
      )}
    </div>
  );
}

/** Quanto do LED foi exibido em relação ao contratado. */
export function EntregaLed({ itens }: { itens: any[] }) {
  return (
    <ul className="pilha g-150">
      {itens.map((x) => (
        <li key={x.painelId} className="pilha g-050">
          <div className="linha entre"><span className="mono">{x.codigo}</span><span className="xs">{x.dias ? `${x.exibidas.toLocaleString('pt-BR')}${x.previstas ? ` de ${x.previstas.toLocaleString('pt-BR')} previstas` : ' exibições'}` : 'sem relatório ainda'}</span></div>
          {x.pct != null && x.dias > 0 && <div className="barra" aria-hidden="true"><i style={{ width: `${Math.min(100, x.pct)}%` }} /></div>}
          {x.dias > 0 && <span className="sm t2">{x.pct != null ? `${x.pct}% entregue · ` : ''}dados até {String(x.ate).split('-').reverse().join('/')}</span>}
        </li>
      ))}
    </ul>
  );
}
