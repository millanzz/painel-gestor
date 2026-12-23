// Deixa o aplicativo de campo abrir sem internet: guarda as telas e o último
// roteiro. Só estas consultas da API são guardadas, e saem ao encerrar a sessão.
const TELAS = 'telas-v1', DADOS = 'dados-v1';
const API = ['/api/auth/sessao', '/api/empresa', '/api/campo/roteiro'];

self.addEventListener('install', (e) => { e.waitUntil(caches.open(TELAS).then((c) => c.add('/')).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => ![TELAS, DADOS].includes(k)).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('message', (e) => { if (e.data === 'sair') e.waitUntil(caches.delete(DADOS)); });

async function redePrimeiro(req, cache, chave) {
  const c = await caches.open(cache);
  try {
    const r = await fetch(req);
    if (r.ok) await c.put(chave, r.clone());
    else if (r.status === 401) await c.delete(chave);
    return r;
  } catch (e) {
    const g = await c.match(chave);
    if (g) return g;
    throw e;
  }
}

self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  if (API.includes(u.pathname)) return e.respondWith(redePrimeiro(e.request, DADOS, u.pathname));
  if (u.pathname.startsWith('/api/') || u.pathname.startsWith('/proposta/')) return;
  if (e.request.mode === 'navigate') return e.respondWith(redePrimeiro(e.request, TELAS, '/'));
  if (u.pathname.startsWith('/assets/')) {
    e.respondWith(caches.open(TELAS).then(async (c) => (await c.match(e.request)) || fetch(e.request).then((r) => { if (r.ok) c.put(e.request, r.clone()); return r; })));
  }
});
