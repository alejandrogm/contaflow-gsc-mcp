// Fechas relativas a hoy, estacionalidad y redondeo determinístico.
import { createHash } from 'node:crypto';

export function today() {
  const fixed = process.env.CONTAFLOW_TODAY;
  if (fixed) return fixed;
  const d = new Date();
  return ymd(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

function ymd(y, m, d) {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function parseDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new Error(`Fecha inválida: ${s}. Usa AAAA-MM-DD`);
  const [y, m, d] = s.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

export function addDays(s, n) {
  const t = new Date(parseDate(s) + n * 86400000);
  return ymd(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

export function diffDays(a, b) {
  return Math.round((parseDate(a) - parseDate(b)) / 86400000);
}

// La fecha de corte de la versión cae en hoy: fecha real = hoy + (day - corte)
export function dateOfDay(day, cutoff, todayStr) {
  return addDays(todayStr, day - cutoff);
}

export function dayOfDate(dateStr, cutoff, todayStr) {
  return cutoff + diffDays(dateStr, todayStr);
}

export function seasonFactor(season, profile, dateStr) {
  const t = new Date(parseDate(dateStr));
  const month = t.getUTCMonth() + 1, dom = t.getUTCDate(), wd = t.getUTCDay();
  let f = season.get(`${profile}|${month}`) ?? 1;
  f *= (wd >= 1 && wd <= 5) ? 1.12 : (wd === 6 ? 0.62 : 0.52);
  if ((month === 12 && dom >= 20) || (month === 1 && dom <= 2)) f *= 0.6;
  return f;
}

// Piso más una moneda con probabilidad igual a la parte decimal, siempre igual para la misma fila
export function sround(x, ...key) {
  const base = Math.floor(x);
  const h = createHash('md5').update(key.map(k => (k === null || k === undefined) ? 'None' : String(k)).join('|')).digest('hex');
  const u = parseInt(h.slice(0, 8), 16) / 0xFFFFFFFF;
  return base + (u < x - base ? 1 : 0);
}

export function fillYear(q, year) {
  return q.replaceAll('{año}', String(year)).replaceAll('{año_anterior}', String(year - 1)).replaceAll('{año_menos_2}', String(year - 2));
}
