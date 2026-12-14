// Lógica compartida por el MCP y la API. Todo es de solo lectura.
import { createHash } from 'node:crypto';
import { today, addDays, diffDays, dateOfDay, seasonFactor, sround, fillYear, parseDate } from './time.js';

const COUNTRY_2_TO_3 = { co: 'col', mx: 'mex', us: 'usa', ec: 'ecu', ve: 'ven' };
const DIMENSIONS = ['query', 'page', 'country', 'device', 'searchAppearance', 'date'];
const MAX_SORT_ROWS = 50000;

export class GscError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

export function createGsc(ds, version, options = {}) {
  if (!(version in ds.versions)) throw new Error(`Versión desconocida: ${version}. Usa v0, v1 o v2`);
  const cutoff = ds.versions[version];
  const minDay = cutoff - ds.windowDays + 1;
  // El dataset guarda las URLs con el dominio por defecto. Con --site-url se cambia al
  // responder y se deshace el cambio en lo que entra.
  const siteUrl = options.siteUrl || ds.siteUrl;
  const swap = (from, to) => u => (u && u.startsWith(from) ? to + u.slice(from.length) : u);
  const toPublic = swap(ds.siteUrl, siteUrl);
  const toInternal = swap(siteUrl, ds.siteUrl);
  const publicPages = new Map([...ds.pages].map(([id, url]) => [id, toPublic(url)]));

  function normSite(s) {
    if (!s) throw new GscError('site_url es obligatorio');
    const a = s.endsWith('/') ? s : s + '/';
    if (a !== siteUrl) throw new GscError(`Permission denied for ${s}: User does not have sufficient permission for site '${s}'. See also: https://support.google.com/webmasters/answer/2451999.`, 403);
    return siteUrl;
  }

  function normCountry(c) {
    if (!c) return null;
    const l = c.toLowerCase();
    return COUNTRY_2_TO_3[l] ?? l;
  }

  // ---------------------------------------------------------------- performance
  // filters: [{dimension, operator, expression}] con equals, notEquals, contains, notContains, includingRegex, excludingRegex
  function aggregate({ start, end, dimensions, filters, searchType }) {
    const t = today();
    const lastDate = addDays(t, -ds.lagDays);
    const firstDate = dateOfDay(minDay, cutoff, t);
    const s = parseDate(start) < parseDate(firstDate) ? firstDate : start;
    const e = parseDate(end) > parseDate(lastDate) ? lastDate : end;
    const out = new Map();
    if ((searchType && searchType !== 'web') || parseDate(s) > parseDate(e) || dimensions.includes('searchAppearance')) return out;

    const d0 = cutoff + diffDays(s, t);
    const d1 = cutoff + diffDays(e, t);
    const useQuery = dimensions.includes('query') || filters.some(f => f.dimension === 'query');
    const year = Number(t.slice(0, 4));
    const tests = filters.map(f => ({ ...f, test: makeTest(f) }));

    const sql = useQuery
      ? 'SELECT day, query_id AS q, page_id AS p, country AS c, device AS dv, base_impressions AS bi, base_clicks AS bc, position AS pos FROM query_rows WHERE day BETWEEN ? AND ?'
      : 'SELECT day, NULL AS q, page_id AS p, country AS c, device AS dv, base_impressions AS bi, base_clicks AS bc, position_sum AS pos FROM total_rows WHERE day BETWEEN ? AND ?';
    const dateCache = new Map();
    for (const r of ds.db.prepare(sql).iterate(d0, d1)) {
      let date = dateCache.get(r.day);
      if (!date) { date = dateOfDay(r.day, cutoff, t); dateCache.set(r.day, date); }
      const qrow = useQuery ? ds.queries.get(r.q) : null;
      const profile = qrow ? qrow.season_profile : 'general';
      const f = seasonFactor(ds.season, profile, date);
      const imp = sround(r.bi * f, 'i', r.day, r.q, r.p, r.c, r.dv);
      if (imp === 0) continue;
      const clk = Math.min(imp, sround(r.bc * f, 'c', r.day, r.q, r.p, r.c, r.dv));
      const values = {
        query: qrow ? fillYear(qrow.query, year) : null,
        page: publicPages.get(r.p), country: r.c, device: r.dv, date,
      };
      if (!tests.every(x => x.test(values[x.dimension]))) continue;
      const key = JSON.stringify(dimensions.map(d => values[d]));
      let a = out.get(key);
      if (!a) { a = { keys: dimensions.map(d => values[d]), clicks: 0, impressions: 0, posSum: 0 }; out.set(key, a); }
      a.clicks += clk; a.impressions += imp;
      a.posSum += useQuery ? r.pos * imp : (r.pos / r.bi) * imp;
    }
    return out;
  }

  function makeTest({ operator = 'equals', expression = '' }) {
    const e = String(expression);
    const el = e.toLowerCase();
    switch (operator) {
      case 'equals': return v => v === e;
      case 'notEquals': return v => v !== e;
      case 'contains': return v => v != null && v.toLowerCase().includes(el);
      case 'notContains': return v => v == null || !v.toLowerCase().includes(el);
      case 'includingRegex': { const re = new RegExp(e); return v => v != null && re.test(v); }
      case 'excludingRegex': { const re = new RegExp(e); return v => v == null || !re.test(v); }
      default: throw new GscError(`Operador no soportado: ${operator}`);
    }
  }

  function toRows(map) {
    return [...map.values()].map(a => ({
      keys: a.keys, clicks: a.clicks, impressions: a.impressions,
      ctr: a.impressions ? a.clicks / a.impressions : 0,
      position: a.impressions ? a.posSum / a.impressions : 0,
    }));
  }

  function validateDims(dimensions) {
    for (const d of dimensions) if (!DIMENSIONS.includes(d)) throw new GscError(`Dimensión no soportada: ${d}`);
  }

  function performance(p = {}) {
    normSite(p.site_url);
    const t = today();
    const end_date = p.end_date || t;
    const start_date = p.start_date || addDays(end_date, -27);
    parseDate(start_date); parseDate(end_date);
    const dimensions = p.dimensions || [];
    validateDims(dimensions);
    const filters = [];
    if (p.query_contains) filters.push({ dimension: 'query', operator: 'contains', expression: p.query_contains });
    if (p.page_contains) filters.push({ dimension: 'page', operator: 'contains', expression: p.page_contains });
    if (p.country) filters.push({ dimension: 'country', operator: 'equals', expression: normCountry(p.country) });
    if (p.device) filters.push({ dimension: 'device', operator: 'equals', expression: String(p.device).toUpperCase() });
    const search_type = p.search_type || 'web';
    const row_limit = p.row_limit ?? 100;
    const order_by = p.order_by || 'clicks';
    if (!['clicks', 'impressions', 'ctr', 'position'].includes(order_by)) throw new GscError(`order_by inválido: ${order_by}`);
    const order = p.order || (order_by === 'position' ? 'asc' : 'desc');
    const min_impressions = p.min_impressions ?? 0;

    let rows = toRows(aggregate({ start: start_date, end: end_date, dimensions, filters, searchType: search_type }));
    if (['ctr', 'position'].includes(order_by) && min_impressions > 0) rows = rows.filter(r => r.impressions >= min_impressions);
    const scanned = Math.min(rows.length, MAX_SORT_ROWS);
    const dir = order === 'asc' ? 1 : -1;
    rows.sort((a, b) => dir * (a[order_by] - b[order_by]) || (b.clicks - a.clicks) || (b.impressions - a.impressions));
    const has_more = rows.length > row_limit;
    rows = rows.slice(0, row_limit);

    const res = {
      site_url: siteUrl, start_date, end_date, dimensions, search_type, row_limit, order_by, order, min_impressions, rows,
      meta: { rows_scanned: scanned, sorted_by: { order_by, order }, complete: rows.length <= MAX_SORT_ROWS, has_more },
    };

    if (p.compare_previous) {
      const len = diffDays(end_date, start_date) + 1;
      const pe = addDays(start_date, -1), ps = addDays(start_date, -len);
      const prev = new Map(toRows(aggregate({ start: ps, end: pe, dimensions, filters, searchType: search_type })).map(r => [JSON.stringify(r.keys), r]));
      let missing = 0;
      for (const r of rows) {
        const q = prev.get(JSON.stringify(r.keys));
        if (!q) { missing++; continue; }
        r.previous = { clicks: q.clicks, impressions: q.impressions, ctr: q.ctr, position: q.position };
        r.delta = { clicks: r.clicks - q.clicks, impressions: r.impressions - q.impressions, ctr: r.ctr - q.ctr, position: r.position - q.position };
      }
      res.meta.previous_complete = true;
      res.meta.previous_rows_scanned = prev.size;
      if (missing) res.meta.note = `${missing} returned rows had no matching previous-period data.`;
      res.previous_period = { start_date: ps, end_date: pe };
    }
    return res;
  }

  // Para la API con forma de Google
  function searchAnalyticsQuery(siteParam, body = {}) {
    normSite(siteParam);
    const dimensions = body.dimensions || [];
    validateDims(dimensions);
    if (!body.startDate || !body.endDate) throw new GscError('startDate y endDate son obligatorios');
    const filters = [];
    for (const g of body.dimensionFilterGroups || []) for (const f of g.filters || []) {
      filters.push({ dimension: f.dimension, operator: f.operator || 'equals', expression: f.dimension === 'country' ? normCountry(f.expression) : f.expression });
    }
    const rowLimit = Math.min(body.rowLimit ?? 1000, 25000);
    const startRow = body.startRow ?? 0;
    let rows = toRows(aggregate({ start: body.startDate, end: body.endDate, dimensions, filters, searchType: body.type || body.searchType || 'web' }));
    rows.sort((a, b) => (b.clicks - a.clicks) || (b.impressions - a.impressions));
    rows = rows.slice(startRow, startRow + rowLimit);
    const out = { rows, responseAggregationType: dimensions.includes('page') ? 'byPage' : 'byProperty' };
    if (!rows.length) delete out.rows;
    return out;
  }

  // ---------------------------------------------------------------- sitemaps
  function sitemapRows() {
    const t = today();
    const all = ds.db.prepare('SELECT path, from_day, submitted, indexed FROM sitemaps WHERE from_day <= ? ORDER BY from_day').all(cutoff);
    if (!all.length) return [];
    const first = all[0], last = all[all.length - 1];
    return [{
      path: toPublic(last.path),
      lastSubmitted: dateOfDay(Math.max(first.from_day, minDay), cutoff, t),
      lastDownloaded: dateOfDay(cutoff - 3, cutoff, t),
      isPending: false, isSitemapsIndex: false, type: 'sitemap', errors: 0, warnings: 0,
      contents: [{ type: 'web', submitted: last.submitted, indexed: last.indexed }],
    }];
  }

  function sitemaps(p = {}) {
    const site_url = normSite(p.site_url);
    let list = sitemapRows();
    if (p.sitemap_url) list = list.filter(s => s.path === p.sitemap_url);
    return { site_url, sitemaps: list };
  }

  // ---------------------------------------------------------------- url inspection
  let quotaUsed = 0;
  // Las URLs sin cambios quedan con su rastreo anterior a la ventana. Google vuelve a
  // rastrearlas, así que se les asigna un día reciente y estable: home 0-2 días antes del
  // último dato, el resto 0-27 días.
  function recrawlDay(url) {
    const n = createHash('md5').update(url).digest().readUInt32BE(0);
    return cutoff - ds.lagDays - (n % (url === ds.siteUrl ? 3 : 28));
  }

  function inspectOne(publicUrl) {
    const t = today();
    const url = toInternal(publicUrl);
    const alt = url.endsWith('/') ? url.slice(0, -1) : url + '/';
    const rows = ds.db.prepare('SELECT * FROM url_states WHERE url IN (?, ?) AND from_day <= ? ORDER BY from_day DESC LIMIT 1').all(url, alt, cutoff);
    if (!rows.length) {
      return { url: publicUrl, indexing_status: 'NEUTRAL', coverage_state: 'URL is unknown to Google', robots_txt_state: null,
        google_canonical: null, user_canonical: null, last_crawl_time: null, page_fetch_state: null,
        mobile_usability: { verdict: 'VERDICT_UNSPECIFIED', issues: [] } };
    }
    const r = rows[0];
    const crawlDay = r.from_day < minDay ? recrawlDay(r.url) : r.last_crawl_day;
    return {
      url: publicUrl, indexing_status: r.indexing_status, coverage_state: r.coverage_state, robots_txt_state: r.robots_txt_state,
      google_canonical: toPublic(r.google_canonical), user_canonical: toPublic(r.user_canonical),
      last_crawl_time: `${dateOfDay(crawlDay, cutoff, t)}T09:12:03Z`, page_fetch_state: r.page_fetch_state,
      mobile_usability: { verdict: 'VERDICT_UNSPECIFIED', issues: [] },
    };
  }

  function normUrl(u) {
    if (u.startsWith('/')) return siteUrl.replace(/\/$/, '') + u;
    return u;
  }

  function urlInspection(p = {}) {
    const site_url = normSite(p.site_url);
    if (!Array.isArray(p.urls) || !p.urls.length) throw new GscError('urls es obligatorio');
    const max = Math.min(Math.max(p.max_urls ?? 25, 1), 100);
    const seen = new Set(), results = [], invalid = [], notProcessed = [];
    let dups = 0;
    for (const raw of p.urls) {
      const u = normUrl(String(raw));
      if (seen.has(u)) { dups++; continue; }
      seen.add(u);
      const base = siteUrl.replace(/\/$/, '');
      if (u !== base && !u.startsWith(base + '/')) { invalid.push(raw); continue; }
      if (results.length >= max) { notProcessed.push(u); continue; }
      results.push(inspectOne(u));
      quotaUsed++;
    }
    return {
      site_url, results, invalid_urls: invalid, duplicates_removed: dups, urls_not_processed: notProcessed,
      quota: { used_daily: quotaUsed, used_minute: results.length, remaining_daily: Math.max(0, 2000 - quotaUsed), remaining_minute: Math.max(0, 600 - results.length) },
      message: '',
    };
  }

  function properties() {
    return { properties: [{ site_url: siteUrl, permission_level: 'siteRestrictedUser' }] };
  }

  return { version, cutoff, siteUrl, performance, searchAnalyticsQuery, sitemaps, sitemapRows, urlInspection, inspectOne, properties, normSite };
}
