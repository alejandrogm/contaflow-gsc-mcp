#!/usr/bin/env node
// API local con la forma de la API de Google Search Console, para n8n y OpenBot.
import { createServer } from 'node:http';
import { openDataset } from './lib/db.js';
import { createGsc, GscError } from './lib/core.js';
import { readVersion, readSiteUrl } from './lib/args.js';

const version = readVersion();
const siteUrl = readSiteUrl();
const ds = await openDataset();
const gsc = createGsc(ds, version, { siteUrl });
const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '127.0.0.1';

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

function googleError(res, status, message) {
  const reason = { 400: 'INVALID_ARGUMENT', 403: 'PERMISSION_DENIED', 404: 'NOT_FOUND', 405: 'METHOD_NOT_ALLOWED' }[status] || 'INTERNAL';
  send(res, status, { error: { code: status, message, status: reason } });
}

async function readBody(req) {
  let data = '';
  for await (const chunk of req) data += chunk;
  if (!data) return {};
  try { return JSON.parse(data); } catch { throw new GscError('El cuerpo no es JSON válido'); }
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const path = url.pathname;

    if (['PUT', 'PATCH', 'DELETE'].includes(req.method)) return googleError(res, 405, 'Solo lectura');

    // sites.list
    if (path === '/webmasters/v3/sites') {
      if (req.method !== 'GET') return googleError(res, 405, 'Solo lectura');
      return send(res, 200, { siteEntry: [{ siteUrl: gsc.siteUrl, permissionLevel: 'siteRestrictedUser' }] });
    }

    // searchanalytics.query
    let m = path.match(/^\/webmasters\/v3\/sites\/([^/]+)\/searchAnalytics\/query$/);
    if (m) {
      if (req.method !== 'POST') return googleError(res, 405, 'Solo lectura');
      return send(res, 200, gsc.searchAnalyticsQuery(decodeURIComponent(m[1]), await readBody(req)));
    }

    // sitemaps.list y sitemaps.get
    m = path.match(/^\/webmasters\/v3\/sites\/([^/]+)\/sitemaps(?:\/([^/]+))?$/);
    if (m) {
      if (req.method !== 'GET') return googleError(res, 405, 'Solo lectura: no se pueden enviar ni borrar sitemaps');
      gsc.normSite(decodeURIComponent(m[1]));
      const list = gsc.sitemapRows().map(s => ({ ...s, errors: String(s.errors), warnings: String(s.warnings), contents: s.contents.map(c => ({ ...c, submitted: String(c.submitted), indexed: String(c.indexed) })) }));
      if (m[2]) {
        const one = list.find(s => s.path === decodeURIComponent(m[2]));
        return one ? send(res, 200, one) : googleError(res, 404, 'Sitemap no encontrado');
      }
      return send(res, 200, { sitemap: list });
    }

    // urlInspection.index.inspect
    if (path === '/v1/urlInspection/index:inspect') {
      if (req.method !== 'POST') return googleError(res, 405, 'Solo lectura');
      const body = await readBody(req);
      gsc.normSite(body.siteUrl);
      if (!body.inspectionUrl) throw new GscError('inspectionUrl es obligatorio');
      const r = gsc.urlInspection({ site_url: body.siteUrl, urls: [body.inspectionUrl], max_urls: 1 }).results[0];
      if (!r) throw new GscError('inspectionUrl no pertenece a la propiedad');
      return send(res, 200, {
        inspectionResult: {
          indexStatusResult: {
            verdict: r.indexing_status, coverageState: r.coverage_state, robotsTxtState: r.robots_txt_state,
            indexingState: r.coverage_state.includes('noindex') ? 'BLOCKED_BY_META_TAG' : 'INDEXING_ALLOWED',
            lastCrawlTime: r.last_crawl_time, pageFetchState: r.page_fetch_state,
            googleCanonical: r.google_canonical, userCanonical: r.user_canonical,
          },
          mobileUsabilityResult: { verdict: 'VERDICT_UNSPECIFIED', issues: [] },
        },
      });
    }

    return googleError(res, 404, `Ruta no encontrada: ${path}`);
  } catch (e) {
    return googleError(res, e instanceof GscError ? e.status : 400, e.message);
  }
});

server.listen(PORT, HOST, () => {
  console.log(`API de Search Console de Contaflow (versión ${version}) en http://${HOST === '127.0.0.1' ? 'localhost' : HOST}:${PORT}`);
});
