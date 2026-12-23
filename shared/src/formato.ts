const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

export const money = (v: number | string | null | undefined) => BRL.format(Number(v) || 0);

/** R$ 66,2 mil · R$ 8.100 (sem centavos quando redondo). */
export function moneyCurto(v: number): string {
  v = Number(v) || 0;
  if (Math.abs(v) >= 10000) return 'R$ ' + (v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' mil';
  return money(v).replace(/,00$/, '');
}

export const num = (v: number, d = 0) => (Number(v) || 0).toLocaleString('pt-BR', { maximumFractionDigits: d, minimumFractionDigits: d });
export const pct = (v: number) => num(v, 1).replace(/,0$/, '') + '%';
export const digitos = (s: string) => String(s || '').replace(/\D/g, '');

export function linkWhatsApp(tel: string, msg: string): string {
  let d = digitos(tel);
  if (d.length && d.length <= 11) d = '55' + d;
  return `https://wa.me/${d}?text=${encodeURIComponent(msg)}`;
}

export function distanciaM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371e3, r = (x: number) => (x * Math.PI) / 180;
  const dl = r(lat2 - lat1), dn = r(lng2 - lng1);
  const h = Math.sin(dl / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(dn / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}

export const iniciais = (nome: string) =>
  String(nome || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('');

/** Texto de uma planilha CSV. O Excel no Brasil costuma salvar em ANSI (Windows-1252), não em UTF-8. */
export function decodificarTexto(b: ArrayBuffer | Uint8Array): string {
  const u = b instanceof Uint8Array ? b : new Uint8Array(b);
  let s: string;
  try { s = new TextDecoder('utf-8', { fatal: true }).decode(u); } catch { s = new TextDecoder('windows-1252').decode(u); }
  return s.replace(/^\uFEFF/, '');
}

/** Número digitado à brasileira: "R$ 1.800,00", "1800.50", "1.800" → 1800. Vazio → null; texto → NaN. */
export function numBR(s: string | number | null | undefined): number | null {
  if (typeof s === 'number') return s;
  const t = String(s ?? '').replace(/R\$|\s/g, '');
  if (!t) return null;
  if (t.includes(',')) return Number(t.replace(/\./g, '').replace(',', '.'));
  return Number(/^-?\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, '') : t);
}

/** Data em dd/mm/aaaa, dd/mm/aa ou aaaa-mm-dd; null se não existir no calendário. */
export function dataValida(s: string): string | null {
  const t = String(s || '').trim();
  const br = /^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})$/.exec(t);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  const [y, m, d] = br ? [Number(br[3].length === 2 ? '20' + br[3] : br[3]), +br[2], +br[1]] : iso ? [+iso[1], +iso[2], +iso[3]] : [0, 0, 0];
  const x = new Date(y, m - 1, d);
  if (!y || x.getFullYear() !== y || x.getMonth() !== m - 1 || x.getDate() !== d) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
