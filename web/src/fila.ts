// Fila de fotos do campo: a foto fica guardada no aparelho (IndexedDB) e sobe
// quando houver internet. Cada foto tem um id próprio, então reenviar não duplica.
import { useEffect, useState } from 'react';
import { api, ErroApi } from './api';

export interface FotoFila {
  id: string; membroId: string; painelId: string; osId: string; tipo: string; rotulo: string; arquivo: Blob; nome: string;
  capturadaEm: string; lat?: number; lng?: number; precisao?: number; erro?: string;
}

function abrir(): Promise<IDBDatabase> {
  return new Promise((ok, falha) => {
    const r = indexedDB.open('painel-gestor', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('fotos', { keyPath: 'id' });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => falha(r.error);
  });
}
async function op<T>(modo: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await abrir();
  try {
    return await new Promise<T>((ok, falha) => {
      const t = db.transaction('fotos', modo);
      const r = fn(t.objectStore('fotos'));
      t.oncomplete = () => ok(r.result);
      t.onerror = t.onabort = () => falha(t.error);
    });
  } finally { db.close(); }
}
const mudou = () => window.dispatchEvent(new Event('fila-fotos'));
export const listar = async (membroId: string) => (await op<FotoFila[]>('readonly', (s) => s.getAll())).filter((f) => f.membroId === membroId).sort((a, b) => (a.capturadaEm < b.capturadaEm ? -1 : 1));
export const guardar = async (f: FotoFila) => { await op('readwrite', (s) => s.put(f)); mudou(); };
export const descartar = async (id: string) => { await op('readwrite', (s) => s.delete(id)); mudou(); };

export async function enviar(f: FotoFila) {
  const r = await api.enviar('/campo/fotos', {
    arquivo: new File([f.arquivo], f.nome, { type: f.arquivo.type }), painelId: f.painelId, osId: f.osId, tipo: f.tipo, envioId: f.id, capturadaEm: f.capturadaEm,
    lat: f.lat?.toString(), lng: f.lng?.toString(), precisao: f.precisao?.toString(),
  });
  await descartar(f.id).catch(() => {});
  return r;
}

/** Sem internet (ou servidor fora do ar): vale tentar de novo. Recusa do servidor, não. */
export const semConexao = (e: unknown) => !(e instanceof ErroApi) || e.status >= 500 || e.status === 429 || e.status === 401;

let sincronizando = false;
export async function sincronizar(membroId: string) {
  if (sincronizando) return 0;
  sincronizando = true;
  let n = 0;
  try {
    for (const f of await listar(membroId)) {
      if (f.erro) continue;
      try { await enviar(f); n++; } catch (e) {
        if (semConexao(e)) break;
        await guardar({ ...f, erro: (e as Error).message });
      }
    }
  } finally { sincronizando = false; }
  return n;
}

/** Fotos esperando envio; tenta de novo ao voltar a internet e a cada minuto. */
export function useFila(membroId: string | null | undefined, aoEnviar: (n: number) => void) {
  const [fila, setFila] = useState<FotoFila[]>([]);
  useEffect(() => {
    if (!membroId || !('indexedDB' in window)) return;
    let vivo = true;
    const ler = () => listar(membroId).then((l) => vivo && setFila(l)).catch(() => {});
    const subir = () => { if (navigator.onLine) sincronizar(membroId).then((n) => { if (n && vivo) aoEnviar(n); }).catch(() => {}); };
    ler(); subir();
    window.addEventListener('fila-fotos', ler);
    window.addEventListener('online', subir);
    const t = setInterval(subir, 60_000);
    return () => { vivo = false; window.removeEventListener('fila-fotos', ler); window.removeEventListener('online', subir); clearInterval(t); };
  }, [membroId]);
  return fila;
}

export type Posicao = { lat: number; lng: number; precisao: number } | null;
/** Posição do aparelho. Os navegadores apagam o GPS de dentro da foto, por isso ela é pedida à parte. */
export function posicao(): Promise<Posicao> {
  return new Promise((ok) => {
    if (!navigator.geolocation) return ok(null);
    navigator.geolocation.getCurrentPosition(
      (p) => ok({ lat: p.coords.latitude, lng: p.coords.longitude, precisao: Math.round(p.coords.accuracy) }),
      () => ok(null), { enableHighAccuracy: true, timeout: 15_000, maximumAge: 30_000 });
  });
}
