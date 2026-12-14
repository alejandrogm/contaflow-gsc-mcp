import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

process.env.CONTAFLOW_TODAY = '2027-06-15';
const { openDataset } = await import('../lib/db.js');
const { createGsc } = await import('../lib/core.js');
const { addDays } = await import('../lib/time.js');

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixture = JSON.parse(readFileSync(join(ROOT, 'tests', 'fixture.json'), 'utf8'));
const ds = await openDataset();
const T = process.env.CONTAFLOW_TODAY;
const SITE = ds.siteUrl;
const v = { v0: createGsc(ds, 'v0'), v1: createGsc(ds, 'v1'), v2: createGsc(ds, 'v2') };

test('los números coinciden con la réplica en Python del generador', () => {
  for (const [version, [a, b]] of Object.entries(fixture.windows)) {
    for (const dims of [['query', 'page'], ['page']]) {
      const res = v[version].performance({ site_url: SITE, start_date: addDays(T, -a), end_date: addDays(T, -b), dimensions: dims, row_limit: 100000, order_by: 'impressions' });
      const byKey = new Map(res.rows.map(r => [JSON.stringify(r.keys), r]));
      for (const exp of fixture.expected[`${version}_${dims.join('_')}`]) {
        const got = byKey.get(JSON.stringify(exp.keys));
        assert.ok(got, `falta ${exp.keys}`);
        assert.equal(got.impressions, exp.impressions, `impresiones de ${exp.keys}`);
        assert.equal(got.clicks, exp.clicks, `clics de ${exp.keys}`);
        assert.ok(Math.abs(got.position - exp.position) < 0.01, `posición de ${exp.keys}`);
      }
    }
  }
});

test('la respuesta de performance tiene la forma de ranki_search_console', () => {
  const res = v.v0.performance({ site_url: SITE, dimensions: ['query', 'page'], row_limit: 3, compare_previous: true });
  for (const k of ['site_url', 'start_date', 'end_date', 'dimensions', 'search_type', 'row_limit', 'order_by', 'order', 'min_impressions', 'rows', 'meta', 'previous_period']) assert.ok(k in res, k);
  assert.equal(res.end_date, T);
  assert.equal(res.start_date, addDays(T, -27));
  assert.equal(res.rows.length, 3);
  for (const k of ['keys', 'clicks', 'impressions', 'ctr', 'position']) assert.ok(k in res.rows[0], k);
  assert.deepEqual(Object.keys(res.meta.sorted_by), ['order_by', 'order']);
});

test('la suma por consulta es menor que el total de las páginas', () => {
  const q = v.v0.performance({ site_url: SITE, dimensions: ['query', 'page'], row_limit: 100000 });
  const p = v.v0.performance({ site_url: SITE, dimensions: ['page'], row_limit: 100000 });
  const sq = q.rows.reduce((s, r) => s + r.impressions, 0);
  const sp = p.rows.reduce((s, r) => s + r.impressions, 0);
  assert.ok(sq < sp, `${sq} < ${sp}`);
});

test('hoy y ayer no tienen datos', () => {
  const res = v.v0.performance({ site_url: SITE, dimensions: ['date'], start_date: addDays(T, -5), end_date: T, row_limit: 100 });
  const dates = res.rows.map(r => r.keys[0]).sort();
  assert.equal(dates.at(-1), addDays(T, -2));
});

test('los años de las consultas son los del año actual', () => {
  const res = v.v0.performance({ site_url: SITE, dimensions: ['query'], query_contains: 'calendario tributario', row_limit: 50 });
  assert.ok(res.rows.some(r => r.keys[0].includes('2027')));
  assert.ok(!res.rows.some(r => r.keys[0].includes('{')));
});

test('la inspección de URLs refleja el noindex y el canonical', () => {
  const nom = `${SITE}nomina-electronica`, con = `${SITE}contabilidad`;
  assert.match(v.v0.urlInspection({ site_url: SITE, urls: [nom] }).results[0].coverage_state, /noindex/);
  assert.equal(v.v1.urlInspection({ site_url: SITE, urls: [nom] }).results[0].indexing_status, 'PASS');
  assert.equal(v.v1.urlInspection({ site_url: SITE, urls: [con] }).results[0].indexing_status, 'PASS');
  const c2 = v.v2.urlInspection({ site_url: SITE, urls: [con] }).results[0];
  assert.match(c2.coverage_state, /different canonical/);
  assert.equal(c2.google_canonical, SITE);
  assert.equal(v.v0.urlInspection({ site_url: SITE, urls: ['/ayuda/documento-soporte'] }).results[0].coverage_state, 'URL is unknown to Google');
  assert.equal(v.v2.urlInspection({ site_url: SITE, urls: ['/ayuda/documento-soporte'] }).results[0].indexing_status, 'PASS');
});

test('las páginas indexadas tienen un rastreo reciente', () => {
  for (const [url, maxAge] of [[SITE, 4], [`${SITE}contabilidad`, 29]]) {
    const r = v.v0.urlInspection({ site_url: SITE, urls: [url] }).results[0];
    assert.ok(r.last_crawl_time.slice(0, 10) >= addDays(T, -maxAge), `${url}: ${r.last_crawl_time}`);
  }
});

test('otra propiedad responde error', () => {
  assert.throws(() => v.v0.performance({ site_url: 'https://otro-sitio.com/' }), /Permission denied for https:\/\/otro-sitio\.com\//);
});

test('con --site-url todas las URLs salen con el dominio del alumno', () => {
  const MINE = 'https://mi-copia.alumno.workers.dev/';
  for (const version of ['v0', 'v2']) {
    const g = createGsc(ds, version, { siteUrl: MINE });
    const perf = g.performance({ site_url: MINE, dimensions: ['page'], row_limit: 1000 });
    const out = [
      g.properties(), perf, g.sitemaps({ site_url: MINE }),
      g.urlInspection({ site_url: MINE, urls: [MINE, '/contabilidad', `${MINE}nomina-electronica`] }),
    ];
    assert.ok(!JSON.stringify(out).includes('contaflow.ranki.workers.dev'), version);

    const def = v[version].performance({ site_url: SITE, dimensions: ['page'], row_limit: 1000 });
    assert.deepEqual(perf.rows.map(r => [r.keys[0].replace(MINE, SITE), r.impressions]), def.rows.map(r => [r.keys[0], r.impressions]));

    const one = g.performance({ site_url: MINE, dimensions: ['page'], page_contains: `${MINE}contabilidad` });
    assert.ok(one.rows.length > 0 && one.rows.every(r => r.keys[0].startsWith(`${MINE}contabilidad`)));
    assert.equal(g.sitemaps({ site_url: MINE, sitemap_url: `${MINE}sitemap.xml` }).sitemaps.length, 1);
    assert.throws(() => g.performance({ site_url: SITE }), /Permission denied/);
    assert.deepEqual(g.urlInspection({ site_url: MINE, urls: [`${SITE}contabilidad`] }).invalid_urls, [`${SITE}contabilidad`]);
  }
  const c2 = createGsc(ds, 'v2', { siteUrl: MINE }).urlInspection({ site_url: MINE, urls: [`${MINE}contabilidad`] }).results[0];
  assert.match(c2.coverage_state, /different canonical/);
  assert.equal(c2.google_canonical, MINE);
});

test('el MCP y la API reciben --site-url', async () => {
  const MINE = 'https://mi-copia.alumno.workers.dev/';
  const flags = ['--version', 'v0', '--site-url', MINE.slice(0, -1)];
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(ROOT, 'server.js'), ...flags], env: { ...process.env } }));
  try {
    const r = await client.callTool({ name: 'search_console', arguments: { action: 'properties' } });
    assert.equal(JSON.parse(r.content[0].text).properties[0].site_url, MINE);
  } finally {
    await client.close();
  }

  const port = 19787 + Math.floor(Math.random() * 1000);
  const child = spawn(process.execPath, [join(ROOT, 'api.js'), ...flags], { env: { ...process.env, PORT: String(port) } });
  try {
    await new Promise((ok, ko) => { child.stdout.on('data', d => String(d).includes('localhost') && ok()); child.on('exit', ko); });
    const base = `http://127.0.0.1:${port}/webmasters/v3/sites`;
    assert.equal((await (await fetch(base)).json()).siteEntry[0].siteUrl, MINE);
    const q = await fetch(`${base}/${encodeURIComponent(MINE)}/searchAnalytics/query`, {
      method: 'POST', body: JSON.stringify({ startDate: addDays(T, -27), endDate: T, dimensions: ['page'], rowLimit: 3 }),
    });
    assert.ok((await q.json()).rows.every(row => row.keys[0].startsWith(MINE)));
    const sm = await (await fetch(`${base}/${encodeURIComponent(MINE)}/sitemaps`)).json();
    assert.equal(sm.sitemap[0].path, `${MINE}sitemap.xml`);
  } finally {
    child.kill();
  }
});

test('la API responde con forma de Google y no deja escribir', async () => {
  const port = 18787 + Math.floor(Math.random() * 1000);
  const child = spawn(process.execPath, [join(ROOT, 'api.js'), '--version', 'v0'], { env: { ...process.env, PORT: String(port) } });
  try {
    await new Promise((ok, ko) => { child.stdout.on('data', d => String(d).includes('localhost') && ok()); child.on('exit', ko); });
    const base = `http://127.0.0.1:${port}`;
    const site = encodeURIComponent(SITE);
    const q = await fetch(`${base}/webmasters/v3/sites/${site}/searchAnalytics/query`, {
      method: 'POST', body: JSON.stringify({ startDate: addDays(T, -27), endDate: T, dimensions: ['query'], rowLimit: 5 }),
    });
    assert.equal(q.status, 200);
    const body = await q.json();
    assert.equal(body.rows.length, 5);
    assert.equal(body.responseAggregationType, 'byProperty');
    const mcp = v.v0.performance({ site_url: SITE, dimensions: ['query'], row_limit: 5 });
    assert.deepEqual(body.rows.map(r => r.impressions), mcp.rows.map(r => r.impressions));
    assert.equal((await fetch(`${base}/webmasters/v3/sites/${site}/sitemaps/x`, { method: 'PUT' })).status, 405);
    for (const method of ['PUT', 'DELETE']) assert.equal((await fetch(`${base}/webmasters/v3/sites/${site}`, { method })).status, 405);
    assert.equal((await fetch(`${base}/webmasters/v3/sites/${encodeURIComponent('https://otro.com/')}/searchAnalytics/query`, { method: 'POST', body: JSON.stringify({ startDate: T, endDate: T }) })).status, 403);
  } finally {
    child.kill();
  }
});

test('el MCP responde por stdio', async () => {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(ROOT, 'server.js'), '--version', 'v0'], env: { ...process.env } }));
  try {
    const tools = await client.listTools();
    assert.equal(tools.tools[0].name, 'search_console');
    const r = await client.callTool({ name: 'search_console', arguments: { action: 'properties' } });
    assert.equal(JSON.parse(r.content[0].text).properties[0].site_url, SITE);
    const p = await client.callTool({ name: 'search_console', arguments: { action: 'performance', site_url: SITE, dimensions: ['query'], row_limit: 2 } });
    assert.equal(JSON.parse(p.content[0].text).rows.length, 2);
  } finally {
    await client.close();
  }
});
