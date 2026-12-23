import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { Sessao } from '@shared';
import { api } from '../api';
import { useSessao } from '../sessao';
import { Dialogo } from './base';
import { Icone } from './icones';
import { AREAS, FIM, MENU, PORTAL, type AreaTour, type Passo } from './tourPassos';

/**
 * Apresentação do sistema: convite no primeiro acesso, tour geral pelas áreas
 * do perfil e lista para rever cada área. "aberto" vem do botão do menu.
 */
export function Tour({ aberto, fechar }: { aberto: boolean; fechar: () => void }) {
  const { sessao, vê, edita } = useSessao();
  const qc = useQueryClient();
  const nav = useNavigate();
  const [passos, setPassos] = useState<Passo[] | null>(null);
  const [geral, setGeral] = useState(false);
  if (!sessao || sessao.termosPendentes) return null;

  const portal = sessao.perfil === 'cliente';
  const areas = AREAS.filter((a) => vê(a.area) && !(a.area === 'inicio' && sessao.perfil === 'operacao'));
  const pode = (a: AreaTour) => a.passos.filter((p) => !p.se || edita(p.se));

  const visto = () => {
    if (!sessao.tourPendente) return;
    qc.setQueryData<Sessao | null>(['sessao'], (s) => (s ? { ...s, tourPendente: false } : s));
    api.post('/auth/tour').catch(() => { /* tenta de novo no próximo acesso */ });
  };
  const comecar = (p: Passo[], g: boolean) => { fechar(); visto(); setGeral(g); setPassos(p); };
  const comecarGeral = () => comecar(portal ? PORTAL.filter((p) => acharAlvo(p.alvo)) : [MENU, ...areas.map((a) => pode(a)[0]), FIM(sessao.perfil === 'admin')], true);

  if (passos) {
    return <Guia passos={passos} sair={(fim) => { setPassos(null); if (fim && geral && !portal) nav('/'); }}
      mais={geral && !portal ? (p) => { const a = areas.find((x) => x.passos[0] === p); return a ? pode(a).slice(1) : []; } : undefined} />;
  }
  if (aberto && portal) return <Convite nome={sessao.usuario.nome} portal comecar={comecarGeral} depois={fechar} />;
  if (aberto) {
    return (
      <Dialogo titulo="Conhecer o sistema" fechar={fechar} rodape={<><button className="btn btn-sec" onClick={fechar}>Fechar</button><button className="btn btn-pri" onClick={comecarGeral} autoFocus>Fazer o tour completo</button></>}>
        <p className="t2">Faça o tour completo ou escolha uma área.</p>
        <div className="card lista" style={{ flex: 'none' }}>
          {areas.map((a) => (
            <button key={a.area} className="li clicavel" style={{ width: '100%', border: 0, background: 'none', textAlign: 'left' }} onClick={() => comecar(pode(a), false)}>
              <span className="flex1 pilha"><span style={{ fontWeight: 500 }}>{a.nome}</span><span className="sm t3">{a.resumo}</span></span>
              <Icone n="seta" cor="var(--c-text-3)" />
            </button>
          ))}
        </div>
      </Dialogo>
    );
  }
  if (sessao.tourPendente) return <Convite nome={sessao.usuario.nome} portal={portal} areas={areas.length} comecar={comecarGeral} depois={visto} />;
  return null;
}

function Convite({ nome, portal, areas, comecar, depois }: { nome: string; portal: boolean; areas?: number; comecar: () => void; depois: () => void }) {
  return (
    <Dialogo titulo={`Olá, ${nome.split(' ')[0]}`} fechar={depois} rodape={<>
      <button className="btn btn-sec" onClick={depois}>Agora não</button>
      <button className="btn btn-pri" onClick={comecar} autoFocus>Começar o tour</button>
    </>}>
      <p className="t2">{portal
        ? 'Quer uma apresentação rápida do portal? Em menos de um minuto você vê onde ficam as campanhas, as fotos, as artes e os pagamentos.'
        : `Quer uma apresentação rápida do sistema? Passamos pelas ${areas} áreas do seu perfil, e você pode sair quando quiser. Depois, ela continua em "Conhecer o sistema", no menu.`}</p>
    </Dialogo>
  );
}

interface Caixa { x: number; y: number; w: number; h: number }
const FOLGA = 8, MARGEM = 12;

function acharAlvo(sel?: string[]): HTMLElement | null {
  for (const s of sel || []) {
    for (const el of document.querySelectorAll<HTMLElement>(s)) {
      const r = el.getBoundingClientRect();
      // Fora da tela pela esquerda: é o menu recolhido do celular.
      if (r.width > 0 && r.height > 0 && r.right > 0 && r.left < window.innerWidth) return el;
    }
  }
  return null;
}

/** Conduz os passos: abre a tela, rola até o elemento, destaca e mostra o cartão. */
function Guia({ passos: iniciais, sair, mais }: { passos: Passo[]; sair: (terminou: boolean) => void; mais?: (p: Passo) => Passo[] }) {
  const nav = useNavigate();
  const loc = useLocation();
  const aqui = useRef('');
  aqui.current = loc.pathname + loc.search;
  const [passos, setPassos] = useState(iniciais);
  const [i, setI] = useState(0);
  const [pronto, setPronto] = useState(false);
  const [alvo, setAlvo] = useState<HTMLElement | null>(null);
  const [caixa, setCaixa] = useState<Caixa | null>(null);
  const [pos, setPos] = useState<CSSProperties>({});
  const fundo = useRef<HTMLDivElement>(null);
  const cartao = useRef<HTMLElement>(null);
  const p = passos[i];
  const ultimo = i === passos.length - 1;
  const extras = (mais?.(p) || []).filter((e) => !passos.includes(e));

  const ir = (n: number) => { if (n >= passos.length) sair(true); else if (n >= 0 && n !== i) { setPronto(false); setI(n); } };
  const detalhar = () => { setPassos((l) => [...l.slice(0, i + 1), ...extras, ...l.slice(i + 1)]); setPronto(false); setI(i + 1); };

  // Abre a tela do passo e espera o elemento aparecer (a tela pode estar carregando).
  useEffect(() => {
    if (p.rota && p.rota !== aqui.current) nav(p.rota);
    let vivo = true, t = 0, margem: [HTMLElement, string] | null = null;
    const inicio = Date.now();
    const procurar = () => {
      if (!vivo) return;
      // A tela anterior continua à mostra enquanto a nova é baixada.
      const carregando = (!!p.rota && p.rota !== aqui.current) || !!document.querySelector('.quadro .carregando');
      const passou = Date.now() - inicio;
      const el = carregando && passou < 6000 ? null : acharAlvo(p.alvo?.slice(0, passou < 700 ? 1 : undefined));
      if (!el && p.alvo && passou < (carregando ? 6000 : 1200)) { t = window.setTimeout(procurar, 60); return; }
      if (el) {
        const movel = window.innerWidth <= 860;
        margem = [el, el.style.scrollMarginTop];
        el.style.scrollMarginTop = movel ? '72px' : '24px';
        el.scrollIntoView({ block: movel || el.offsetHeight > window.innerHeight * 0.5 ? 'start' : 'center', inline: 'nearest' });
      }
      setAlvo(el); setPronto(true);
    };
    // Dá um instante para a troca de tela acontecer antes de procurar.
    t = window.setTimeout(procurar, 80);
    return () => { vivo = false; clearTimeout(t); if (margem) margem[0].style.scrollMarginTop = margem[1]; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p]);

  // Acompanha o elemento enquanto a tela rola, carrega ou muda de tamanho.
  useLayoutEffect(() => {
    if (!pronto) return;
    let q = 0, antes = '';
    const medir = () => {
      const f = fundo.current?.getBoundingClientRect(), c = cartao.current;
      if (f && c) {
        const movel = f.width <= 860, cw = c.offsetWidth, ch = c.offsetHeight;
        const teto = movel ? f.height - ch - MARGEM * 2 : f.height - 4;
        let b: Caixa | null = null;
        if (alvo && !alvo.isConnected) { const novo = acharAlvo(p.alvo); if (novo) { setAlvo(novo); return; } }
        if (alvo?.isConnected) {
          const r = alvo.getBoundingClientRect();
          const x = Math.max(4, r.left - f.left - FOLGA), y = Math.max(4, r.top - f.top - FOLGA);
          const w = Math.min(f.width - 4, r.right - f.left + FOLGA) - x, h = Math.min(teto, r.bottom - f.top + FOLGA) - y;
          if (w > 0 && h > 0) b = { x, y, w, h };
        }
        const chave = [b?.x, b?.y, b?.w, b?.h, f.width, f.height, ch].map((v) => Math.round(v ?? -1)).join();
        if (chave !== antes) {
          antes = chave;
          setCaixa(b);
          setPos(movel ? { left: 12, right: 12, bottom: 12 } : lugar(b, f.width, f.height, cw, ch));
        }
      }
      q = requestAnimationFrame(medir);
    };
    medir();
    return () => cancelAnimationFrame(q);
  }, [pronto, alvo, p]);

  useEffect(() => { if (pronto) cartao.current?.focus({ preventScroll: true }); }, [pronto, i]);
  useEffect(() => {
    const antes = document.activeElement as HTMLElement | null;
    return () => antes?.focus?.({ preventScroll: true });
  }, []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') sair(false);
      else if (e.key === 'ArrowRight' && pronto) ir(i + 1);
      else if (e.key === 'ArrowLeft' && pronto) ir(i - 1);
      else if (e.key === 'Tab') {
        // O foco fica no cartão enquanto o tour estiver aberto.
        const b = [...(cartao.current?.querySelectorAll('button') || [])], n = b.indexOf(document.activeElement as HTMLButtonElement);
        b[(n + (e.shiftKey ? (n < 0 ? 0 : -1) : 1) + b.length) % b.length]?.focus();
      } else if (!((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) return;
      e.preventDefault(); e.stopPropagation();
    };
    document.addEventListener('keydown', k, true);
    return () => document.removeEventListener('keydown', k, true);
  });

  return (
    <div ref={fundo} className={`tour ${pronto && caixa ? '' : 'cheio'}`}>
      {pronto && caixa && <div className="tour-foco" aria-hidden="true" style={{ transform: `translate(${caixa.x}px, ${caixa.y}px)`, width: caixa.w, height: caixa.h }} />}
      <section ref={cartao} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="tour-t" aria-describedby="tour-x" className="tour-cartao" style={{ ...pos, visibility: pronto ? 'visible' : 'hidden' }}>
        <div className="linha entre g-150">
          <span className="sm t2">{p.area} · {i + 1} de {passos.length}</span>
          <button className="icone-btn" aria-label="Sair do tour" onClick={() => sair(false)}><Icone n="fechar" /></button>
        </div>
        <h2 id="tour-t" className="h-sec">{p.titulo}</h2>
        <p id="tour-x" className="t2">{p.texto}</p>
        {extras.length > 0 && <button className="btn btn-txt tour-mais" onClick={detalhar}>Ver mais desta área</button>}
        <div className="barra" aria-hidden="true"><i style={{ width: `${((i + 1) / passos.length) * 100}%` }} /></div>
        <div className="linha entre g-100">
          {i > 0 ? <button className="btn btn-sec" onClick={() => ir(i - 1)}>Voltar</button> : <span />}
          <button className="btn btn-pri" onClick={() => ir(i + 1)}>{ultimo ? 'Concluir' : 'Próximo'}</button>
        </div>
      </section>
    </div>
  );
}

/** Lado com espaço para o cartão; sem espaço, o canto de baixo. Sem elemento, o centro. */
function lugar(b: Caixa | null, W: number, H: number, cw: number, ch: number): CSSProperties {
  const limY = (y: number) => Math.min(Math.max(MARGEM, y), H - ch - MARGEM), limX = (x: number) => Math.min(Math.max(MARGEM, x), W - cw - MARGEM);
  if (!b) return { left: (W - cw) / 2, top: limY((H - ch) / 2) };
  const d = 8;
  if (b.y + b.h + d + ch + MARGEM <= H) return { left: limX(b.x), top: b.y + b.h + d };
  if (b.x + b.w + d + cw + MARGEM <= W) return { left: b.x + b.w + d, top: limY(b.y) };
  if (b.x - d - cw >= MARGEM) return { left: b.x - d - cw, top: limY(b.y) };
  if (b.y - d - ch >= MARGEM) return { left: limX(b.x), top: b.y - d - ch };
  return { left: W - cw - MARGEM * 1.5, top: H - ch - MARGEM * 1.5 };
}
