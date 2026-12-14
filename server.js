#!/usr/bin/env node
// MCP por stdio. Misma herramienta que ranki_search_console, sobre el dataset de Contaflow.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { openDataset } from './lib/db.js';
import { createGsc } from './lib/core.js';
import { readVersion, readSiteUrl } from './lib/args.js';

const version = readVersion();
const siteUrl = readSiteUrl();
const ds = await openDataset();
const gsc = createGsc(ds, version, { siteUrl });

const server = new McpServer({ name: 'contaflow-gsc-mcp', version: '1.0.0' });

server.registerTool(
  'search_console',
  {
    title: 'Search Console de Contaflow',
    description: `Google Search Console reads for Contaflow (synthetic dataset, version ${version}).

Actions and fields:
- properties: no extra fields.
- performance: site_url (required); start_date?, end_date? (default last 28 days); dimensions?; query_contains?, page_contains?, country?, device?, search_type?; compare_previous?; row_limit? (default 100); order_by clicks|impressions|ctr|position (default clicks); order asc|desc (default desc for clicks/impressions/ctr, asc for position). min_impressions (default 0) filters low-volume rows when sorting by ctr or position.
- sitemaps: site_url (required); sitemap_url? for one sitemap.
- url_inspection: site_url (required), urls (required list), max_urls? (default 25, max 100).`,
    inputSchema: {
      action: z.enum(['properties', 'performance', 'sitemaps', 'url_inspection']).describe('Search Console read operation.'),
      site_url: z.string().default('').describe('Property URL (site URL prefix) for performance/sitemaps/inspection.'),
      start_date: z.string().nullable().optional().describe('YYYY-MM-DD start (performance).'),
      end_date: z.string().nullable().optional().describe('YYYY-MM-DD end (performance).'),
      dimensions: z.array(z.string()).nullable().optional().describe('Group by query, page, country, device, searchAppearance or date.'),
      query_contains: z.string().nullable().optional().describe('Filter rows where query contains text.'),
      page_contains: z.string().nullable().optional().describe('Filter rows where page URL contains text.'),
      country: z.string().nullable().optional().describe('ISO country code filter.'),
      device: z.string().nullable().optional().describe('DESKTOP, MOBILE, or TABLET.'),
      search_type: z.string().nullable().optional().describe('web, image, video, news, discover, googleNews.'),
      compare_previous: z.boolean().default(false).describe('Include prior-period metrics for performance.'),
      row_limit: z.number().int().min(1).default(100).describe('Max rows returned (performance).'),
      order_by: z.string().default('clicks').describe('clicks, impressions, ctr, or position.'),
      order: z.string().nullable().optional().describe('asc or desc override for order_by.'),
      min_impressions: z.number().int().min(0).default(0).describe('Drop low-impression rows when sorting ctr/position.'),
      sitemap_url: z.string().nullable().optional().describe('Optional sitemap URL for action=sitemaps detail.'),
      urls: z.array(z.string()).nullable().optional().describe('URLs to inspect (url_inspection).'),
      max_urls: z.number().int().min(1).max(100).default(25).describe('Cap inspected URLs (max 100).'),
    },
    annotations: { readOnlyHint: true },
  },
  async (args) => {
    try {
      const clean = Object.fromEntries(Object.entries(args).filter(([, v]) => v !== null && v !== undefined));
      let result;
      switch (clean.action) {
        case 'properties': result = gsc.properties(); break;
        case 'performance': result = gsc.performance(clean); break;
        case 'sitemaps': result = gsc.sitemaps(clean); break;
        case 'url_inspection': result = gsc.urlInspection(clean); break;
      }
      return { content: [{ type: 'text', text: JSON.stringify(result) }] };
    } catch (e) {
      return { isError: true, content: [{ type: 'text', text: JSON.stringify({ error: e.message, ...(e.status === 403 && { status: 403 }) }) }] };
    }
  },
);

await server.connect(new StdioServerTransport());
console.error(`contaflow-gsc-mcp listo (versión ${version}, propiedad ${gsc.siteUrl})`);
