// Abre el dataset. La primera vez descomprime data/contaflow.sqlite.gz y crea los índices.
import { existsSync, createReadStream, createWriteStream, renameSync } from 'node:fs';
import { createGunzip } from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DATA_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'data');
const DB_PATH = join(DATA_DIR, 'contaflow.sqlite');
const GZ_PATH = DB_PATH + '.gz';

async function ensureDb() {
  if (existsSync(DB_PATH)) return;
  if (!existsSync(GZ_PATH)) throw new Error(`No encuentro el dataset en ${GZ_PATH}`);
  const tmp = DB_PATH + '.tmp';
  await pipeline(createReadStream(GZ_PATH), createGunzip(), createWriteStream(tmp));
  renameSync(tmp, DB_PATH);
}

export async function openDataset() {
  await ensureDb();
  const db = new DatabaseSync(DB_PATH);
  db.exec(`
    CREATE INDEX IF NOT EXISTS qr_day ON query_rows(day);
    CREATE INDEX IF NOT EXISTS tr_day ON total_rows(day);
  `);
  const meta = Object.fromEntries(db.prepare('SELECT key, value FROM meta').all().map(r => [r.key, r.value]));
  const versions = Object.fromEntries(db.prepare('SELECT version, cutoff_day FROM versions').all().map(r => [r.version, r.cutoff_day]));
  const season = new Map(db.prepare('SELECT profile, month, factor FROM seasonality').all().map(r => [`${r.profile}|${r.month}`, r.factor]));
  const queries = new Map(db.prepare('SELECT id, query, season_profile FROM queries').all().map(r => [r.id, r]));
  const pages = new Map(db.prepare('SELECT id, page FROM pages').all().map(r => [r.id, r.page]));
  return {
    db, versions, season, queries, pages,
    siteUrl: meta.site_url,
    lagDays: Number(meta.lag_days),
    windowDays: Number(meta.window_days),
  };
}
