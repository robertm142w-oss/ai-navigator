#!/usr/bin/env node
/*
 * The Word — analytics, remote-support & control server.
 * Zero dependencies. Needs Node 22.5+ (uses the built-in SQLite).
 *
 *   APP_KEY=...  ADMIN_KEY=...  node server.js
 *
 * Env vars
 *   PORT              default 8787
 *   APP_KEY           key built into the app — devices can only SEND data with it        (required)
 *   ADMIN_KEY         your private portal password — read data, change settings, support (required, 12+ chars)
 *   DATA_DIR          default ./data   (database + per-category folders)
 *   RETENTION_DAYS    usage data kept this long (default 90)
 *   CONTENT_DAYS      Mouth conversations (opt-in) kept this long (default 30)
 *   APP_WEB_DIR       optional: path to The Word's built web folder (Capacitor "www" / "dist").
 *                     Served at /app/ so the portal's Simulator can run the real app.
 *
 * Data is ALSO written as one file per category per day:
 *   data/by-category/<category>/<YYYY-MM-DD>.jsonl     (engagement, device, performance, stability, ...)
 */
'use strict';
process.removeAllListeners('warning');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = Number(process.env.PORT || 8787);
const APP_KEY = process.env.APP_KEY;
const ADMIN_KEY = process.env.ADMIN_KEY;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const RETENTION_DAYS = Number(process.env.RETENTION_DAYS || 90);
const CONTENT_DAYS = Number(process.env.CONTENT_DAYS || 30);
const APP_WEB_DIR = process.env.APP_WEB_DIR ? path.resolve(process.env.APP_WEB_DIR) : null;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.mp4': 'video/mp4',
  '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.wasm': 'application/wasm', '.txt': 'text/plain' };
const CATEGORIES = ['engagement', 'device', 'performance', 'stability', 'acquisition', 'content', 'location'];

if (!APP_KEY || !ADMIN_KEY || ADMIN_KEY.length < 12) {
  console.error('Set APP_KEY and ADMIN_KEY (ADMIN_KEY at least 12 characters), e.g.\n' +
    '  APP_KEY=$(openssl rand -hex 16) ADMIN_KEY=$(openssl rand -hex 24) node server.js');
  process.exit(1);
}

fs.mkdirSync(path.join(DATA_DIR, 'by-category'), { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'analytics.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS events (
    id TEXT PRIMARY KEY, ts INTEGER NOT NULL, received_at INTEGER NOT NULL,
    category TEXT NOT NULL DEFAULT 'engagement', type TEXT NOT NULL, name TEXT NOT NULL,
    session_id TEXT, device_id TEXT, user_id TEXT, screen TEXT, app_version TEXT, platform TEXT,
    country TEXT, region TEXT, duration_ms INTEGER, ok INTEGER, error TEXT, props TEXT
  );
  CREATE INDEX IF NOT EXISTS ev_ts ON events(ts);
  CREATE INDEX IF NOT EXISTS ev_cat ON events(category, ts);
  CREATE INDEX IF NOT EXISTS ev_name ON events(type, name, ts);
  CREATE INDEX IF NOT EXISTS ev_dev ON events(device_id, ts);
  CREATE INDEX IF NOT EXISTS ev_sess ON events(session_id, ts);
  CREATE TABLE IF NOT EXISTS content (
    id TEXT PRIMARY KEY, ts INTEGER NOT NULL, name TEXT, device_id TEXT, session_id TEXT,
    app_version TEXT, input TEXT, output TEXT, model TEXT, field TEXT, screen TEXT
  );
  CREATE INDEX IF NOT EXISTS ct_ts ON content(ts);
  CREATE TABLE IF NOT EXISTS catalog (name TEXT PRIMARY KEY, first_seen INTEGER, app_version TEXT);
  CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS device_overrides (device_id TEXT PRIMARY KEY, data TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS support_devices (device_id TEXT PRIMARY KEY, on_since INTEGER, last_poll INTEGER);
  CREATE TABLE IF NOT EXISTS commands (
    id TEXT PRIMARY KEY, device_id TEXT NOT NULL, action TEXT NOT NULL, test TEXT,
    created INTEGER NOT NULL, status TEXT NOT NULL, ok INTEGER, result TEXT, duration_ms INTEGER, done_at INTEGER
  );
`);

// ---------------- settings (what to collect, priorities, filters) ----------------
const DEFAULT_CATEGORIES = {
  engagement:  { enabled: true, priority: 'normal',  sampleRate: 1 },
  device:      { enabled: true, priority: 'normal',  sampleRate: 1 },
  performance: { enabled: true, priority: 'low',     sampleRate: 1 },
  stability:   { enabled: true, priority: 'instant', sampleRate: 1 },
  acquisition: { enabled: true, priority: 'instant', sampleRate: 1 },
  content:     { enabled: true, priority: 'normal',  sampleRate: 1 },
  location:    { enabled: true, priority: 'normal',  sampleRate: 1 }
};
const DEFAULT_CONFIG = {
  enabled: true, sampleRate: 1, flushIntervalMs: 5000, batchSize: 25, configRefreshMs: 300000,
  categories: DEFAULT_CATEGORIES, dropEvents: [], dropProps: [],
  autoTaps: true, autoScroll: true, fpsSampleEveryMs: 60000, longTaskMs: 200,
  features: {}, debug: false
};
let configCache = null;
function getConfig() {
  if (configCache) return JSON.parse(JSON.stringify(configCache));
  const row = db.prepare('SELECT v FROM settings WHERE k = ?').get('config');
  const saved = row ? JSON.parse(row.v) : {};
  const cfg = Object.assign({}, DEFAULT_CONFIG, saved);
  cfg.categories = {};
  for (const c of CATEGORIES) cfg.categories[c] = Object.assign({}, DEFAULT_CATEGORIES[c], (saved.categories || {})[c]);
  configCache = cfg;
  return JSON.parse(JSON.stringify(cfg));
}
function setConfig(input) {
  const cur = getConfig();
  for (const k of Object.keys(DEFAULT_CONFIG)) if (input[k] !== undefined && k !== 'categories' && k !== 'debug') cur[k] = input[k];
  if (input.categories) for (const c of CATEGORIES) if (input.categories[c]) {
    const v = input.categories[c];
    cur.categories[c] = {
      enabled: v.enabled !== false,
      priority: ['instant', 'normal', 'low'].includes(v.priority) ? v.priority : cur.categories[c].priority,
      sampleRate: Math.min(1, Math.max(0, Number(v.sampleRate ?? cur.categories[c].sampleRate)))
    };
  }
  cur.sampleRate = Math.min(1, Math.max(0, Number(cur.sampleRate)));
  cur.flushIntervalMs = Math.max(1000, Number(cur.flushIntervalMs) || 5000);
  cur.dropEvents = (Array.isArray(cur.dropEvents) ? cur.dropEvents : []).map(String).filter(Boolean).slice(0, 200);
  cur.dropProps = (Array.isArray(cur.dropProps) ? cur.dropProps : []).map(String).filter(Boolean).slice(0, 200);
  cur.debug = false; // debug is per device only
  db.prepare('INSERT INTO settings(k, v) VALUES(?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run('config', JSON.stringify(cur));
  configCache = null;
  return getConfig();
}
function getOverride(deviceId) {
  const r = deviceId && db.prepare('SELECT data FROM device_overrides WHERE device_id = ?').get(deviceId);
  return r ? JSON.parse(r.data) : null;
}
function deviceConfig(deviceId) {
  const cfg = getConfig(); const o = getOverride(deviceId);
  if (o) { cfg.features = Object.assign({}, cfg.features, o.features || {}); cfg.debug = !!o.debug; }
  return cfg;
}

// ---------------- live stream ----------------
const streams = new Set();
function broadcast(kind, data) {
  const msg = `event: ${kind}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of streams) res.write(msg);
}
setInterval(() => { for (const res of streams) res.write(': keepalive\n\n'); }, 25000);

// ---------------- helpers ----------------
function safeEq(a, b) { const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || '')); return x.length === y.length && crypto.timingSafeEqual(x, y); }
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, X-Admin-Key', 'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS' };
function send(res, code, body, type = 'application/json', extra = {}) {
  res.writeHead(code, Object.assign({ 'Content-Type': type, 'Cache-Control': 'no-store' }, CORS, extra));
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}
function readBody(req, limit = 2_000_000) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > limit) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}
const str = (v, n) => (v == null ? null : String(v).slice(0, n));
const num = v => (v == null || v === '' || isNaN(Number(v)) ? null : Number(v));
const rows = (sql, ...p) => db.prepare(sql).all(...p).map(r => Object.assign({}, r));
const one = (sql, ...p) => { const r = db.prepare(sql).get(...p); return r ? Object.assign({}, r) : null; };
const parse = s => { try { return JSON.parse(s || '{}'); } catch { return {}; } };
const day = ts => new Date(ts).toISOString().slice(0, 10);

// Approximate location from hosting-provider headers (Cloudflare, Vercel, Google, Fly-style proxies).
function geo(req) {
  const h = req.headers;
  return {
    country: str(h['cf-ipcountry'] || h['x-vercel-ip-country'] || h['x-appengine-country'] || h['x-country-code'] || null, 8),
    region: str(h['x-vercel-ip-country-region'] || h['x-appengine-region'] || h['cf-region'] || null, 40)
  };
}

// ---------------- ingest ----------------
const insertEv = db.prepare(`INSERT OR IGNORE INTO events
  (id, ts, received_at, category, type, name, session_id, device_id, user_id, screen, app_version, platform, country, region, duration_ms, ok, error, props)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
const insertContent = db.prepare(`INSERT OR IGNORE INTO content (id, ts, name, device_id, session_id, app_version, input, output, model, field, screen) VALUES (?,?,?,?,?,?,?,?,?,?,?)`);

function dropped(cfg, name) {
  return (cfg.dropEvents || []).some(p => p === name || (p.endsWith('*') && name.startsWith(p.slice(0, -1))));
}

function ingest(list, req) {
  const now = Date.now(); const cfg = getConfig(); const g = geo(req); const accepted = []; const files = {};
  db.exec('BEGIN');
  try {
    for (const e of list.slice(0, 500)) {
      if (!e || !e.id || !e.name || !e.type) continue;
      const category = CATEGORIES.includes(e.category) ? e.category : 'engagement';
      const name = str(e.name, 120);
      const isSupportNotice = name === 'support_mode_on' || name === 'support_mode_off';
      if (!isSupportNotice && (!cfg.enabled || !cfg.categories[category].enabled || dropped(cfg, name))) continue; // server-side filter
      let ts = num(e.ts) || now; if (Math.abs(ts - now) > 86400000) ts = now;

      if (category === 'content') {
        const p = e.props || {};
        const r = insertContent.run(str(e.id, 64), ts, name, str(e.device_id, 64), str(e.session_id, 64), str(e.app_version, 40),
          str(p.input, 4000), str(p.output, 4000), str(p.model, 80), str(p.field, 120), str(p.screen_name || e.screen, 120));
        if (r.changes) {
          (files.content = files.content || []).push({ id: e.id, ts, name, device_id: e.device_id, session_id: e.session_id, field: p.field, input: p.input, output: p.output });
          // a marker in the main timeline (no text) so replays know WHERE typing happened, even for content shown separately
          insertEv.run(str(e.id, 64) + ':m', ts, now, 'engagement', 'input', name === 'input' ? 'typed' : name, str(e.session_id, 64), str(e.device_id, 64), null,
            str(p.screen_name || e.screen, 120), str(e.app_version, 40), str(e.platform, 20), g.country, g.region, null, null, null, JSON.stringify({ field: str(p.field, 120), content_id: str(e.id, 64) }));
        }
        continue;
      }

      const props = Object.assign({}, e.props && typeof e.props === 'object' ? e.props : {});
      for (const k of cfg.dropProps || []) delete props[k];
      const ev = {
        id: str(e.id, 64), ts, received_at: now, category, type: str(e.type, 20), name,
        session_id: str(e.session_id, 64), device_id: str(e.device_id, 64), user_id: str(e.user_id, 120),
        screen: str(e.screen, 120), app_version: str(e.app_version, 40), platform: str(e.platform, 20),
        country: g.country, region: g.region,
        duration_ms: num(e.duration_ms), ok: e.ok == null ? null : (e.ok ? 1 : 0), error: str(e.error, 1000),
        props: JSON.stringify(props).slice(0, 6000)
      };
      const r = insertEv.run(ev.id, ev.ts, ev.received_at, ev.category, ev.type, ev.name, ev.session_id, ev.device_id, ev.user_id,
        ev.screen, ev.app_version, ev.platform, ev.country, ev.region, ev.duration_ms, ev.ok, ev.error, ev.props);
      if (!r.changes) continue;
      accepted.push(ev);
      (files[category] = files[category] || []).push(Object.assign({}, ev, { props }));
      if (name === 'support_mode_on') db.prepare('INSERT INTO support_devices(device_id, on_since, last_poll) VALUES(?,?,?) ON CONFLICT(device_id) DO UPDATE SET on_since = excluded.on_since').run(ev.device_id, ts, now);
      if (name === 'support_mode_off') db.prepare('DELETE FROM support_devices WHERE device_id = ?').run(ev.device_id);
      if (name === 'feature_catalog' && Array.isArray(e.catalog)) {
        for (const f of e.catalog.slice(0, 500)) db.prepare('INSERT OR IGNORE INTO catalog(name, first_seen, app_version) VALUES(?,?,?)').run(str(f, 120), now, ev.app_version);
      }
    }
    db.exec('COMMIT');
  } catch (err) { db.exec('ROLLBACK'); throw err; }

  // sorted copies: one folder per category, one file per day
  for (const [category, list2] of Object.entries(files)) {
    const dir = path.join(DATA_DIR, 'by-category', category);
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFile(path.join(dir, day(now) + '.jsonl'), list2.map(x => JSON.stringify(x)).join('\n') + '\n', () => {});
  }
  for (const ev of accepted) broadcast('ev', Object.assign({}, ev, { props: parse(ev.props) }));
  return accepted.length;
}

// ---------------- portal queries ----------------
function where(q, alias = '') {
  const a = alias ? alias + '.' : '';
  const w = [`${a}ts >= ?`]; const p = [num(q.since) || Date.now() - 86400000];
  if (q.until) { w.push(`${a}ts <= ?`); p.push(num(q.until)); }
  for (const f of ['category', 'type', 'name', 'device_id', 'session_id', 'app_version', 'screen', 'country']) if (q[f]) { w.push(`${a}${f} = ?`); p.push(q[f]); }
  if (q.failed === '1') w.push(`(${a}ok = 0 OR ${a}category = 'stability')`);
  if (q.q) { w.push(`(${a}name LIKE ? OR ${a}error LIKE ? OR ${a}props LIKE ? OR ${a}screen LIKE ? OR ${a}device_id LIKE ?)`); const s = `%${q.q}%`; p.push(s, s, s, s, s); }
  return { sql: 'WHERE ' + w.join(' AND '), p };
}
const ERR = "(ok = 0 OR category = 'stability')";

function overview(q) {
  const { sql, p } = where(q);
  const t = one(`SELECT COUNT(*) events, COUNT(DISTINCT device_id) devices, COUNT(DISTINCT session_id) sessions,
      SUM(CASE WHEN ${ERR} THEN 1 ELSE 0 END) errors, SUM(CASE WHEN type='function' THEN 1 ELSE 0 END) calls FROM events ${sql}`, ...p);
  const since = p[0]; const span = Date.now() - since;
  const bucket = span <= 3600000 ? 60000 : span <= 2 * 86400000 ? 3600000 : 86400000;
  const series = rows(`SELECT (ts / ${bucket}) * ${bucket} AS t, COUNT(*) n, SUM(CASE WHEN ${ERR} THEN 1 ELSE 0 END) e,
      COUNT(DISTINCT device_id) d FROM events ${sql} GROUP BY t ORDER BY t`, ...p);
  const active_now = one('SELECT COUNT(DISTINCT device_id) n FROM events WHERE ts >= ?', Date.now() - 300000).n;
  const sess = one(`SELECT AVG(len) avg_len, COUNT(*) n, SUM(CASE WHEN errs > 0 THEN 1 ELSE 0 END) with_err FROM
      (SELECT session_id, MAX(ts) - MIN(ts) len, SUM(CASE WHEN ${ERR} THEN 1 ELSE 0 END) errs FROM events ${sql} GROUP BY session_id)`, ...p);
  const newDevices = one(`SELECT COUNT(*) n FROM (SELECT device_id, MIN(ts) f FROM events GROUP BY device_id) WHERE f >= ?`, since).n;
  const returning = one(`SELECT COUNT(DISTINCT e.device_id) n FROM events e WHERE e.ts >= ? AND e.device_id IN
      (SELECT device_id FROM events WHERE ts < ?)`, since, since).n;
  const screens = rows(`SELECT name, COUNT(*) views, COUNT(DISTINCT device_id) devices FROM events ${sql} AND type='screen'
      GROUP BY name ORDER BY views DESC LIMIT 25`, ...p);
  const countries = rows(`SELECT COALESCE(country,'unknown') country, COUNT(DISTINCT device_id) devices FROM events ${sql} GROUP BY country ORDER BY devices DESC LIMIT 15`, ...p);
  const categories = rows(`SELECT category, COUNT(*) n FROM events ${sql} GROUP BY category ORDER BY n DESC`, ...p);
  return Object.assign({}, t, {
    active_now, bucket, series, screens, countries, categories, new_devices: newDevices, returning_devices: returning,
    avg_session_ms: sess && sess.avg_len ? Math.round(sess.avg_len) : 0,
    crash_free_pct: sess && sess.n ? Math.round(1000 * (sess.n - sess.with_err) / sess.n) / 10 : 100
  });
}

const SORTS = { calls: 'calls', devices: 'devices', avg_ms: 'avg_ms', max_ms: 'max_ms', errors: 'errors', error_rate: 'error_rate', last_seen: 'last_seen', name: 'name' };
function functions(q) {
  const { sql, p } = where(q);
  const sort = SORTS[q.sort] || 'calls'; const dir = q.dir === 'asc' ? 'ASC' : 'DESC';
  const list = rows(`SELECT category, type, name, COUNT(*) calls, COUNT(DISTINCT device_id) devices,
      ROUND(AVG(duration_ms)) avg_ms, MAX(duration_ms) max_ms, SUM(CASE WHEN ${ERR} THEN 1 ELSE 0 END) errors,
      ROUND(100.0 * SUM(CASE WHEN ${ERR} THEN 1 ELSE 0 END) / COUNT(*), 1) error_rate, MAX(ts) last_seen
      FROM events ${sql} GROUP BY category, type, name ORDER BY ${sort} ${dir} LIMIT 500`, ...p);
  for (const f of list) {
    if (f.avg_ms == null) continue;
    const d = rows(`SELECT duration_ms d FROM events ${sql} AND type = ? AND name = ? AND duration_ms IS NOT NULL ORDER BY d`, ...p, f.type, f.name);
    f.p95_ms = d.length ? d[Math.min(d.length - 1, Math.floor(d.length * 0.95))].d : null;
  }
  return list;
}

// Features that exist (catalog) vs. how much they were used in the range — the "not engaged with" view.
function featureUsage(q) {
  const since = num(q.since) || Date.now() - 7 * 86400000;
  const totalDevices = one('SELECT COUNT(DISTINCT device_id) n FROM events WHERE ts >= ?', since).n || 0;
  const cat = rows('SELECT name, first_seen, app_version FROM catalog ORDER BY name');
  const used = Object.fromEntries(rows(`SELECT name, COUNT(*) uses, COUNT(DISTINCT device_id) devices, MAX(ts) last_used
      FROM events WHERE ts >= ? AND type IN ('function','event','screen') GROUP BY name`, since).map(r => [r.name, r]));
  return cat.map(c => {
    const u = used[c.name] || { uses: 0, devices: 0, last_used: null };
    return Object.assign(c, u, { reach_pct: totalDevices ? Math.round(1000 * u.devices / totalDevices) / 10 : 0 });
  }).sort((a, b) => a.uses - b.uses);
}

// Where sessions end: last screen of each session (drop-off).
function dropoff(q) {
  const { sql, p } = where(q);
  return rows(`SELECT screen, COUNT(*) sessions_ended FROM (
      SELECT session_id, screen FROM events e1 ${sql} AND screen IS NOT NULL AND ts = (SELECT MAX(ts) FROM events e2 WHERE e2.session_id = e1.session_id AND e2.screen IS NOT NULL)
      GROUP BY session_id) GROUP BY screen ORDER BY sessions_ended DESC LIMIT 25`, ...p);
}

function stability(q) {
  const { sql, p } = where(q);
  const groups = rows(`SELECT name, COALESCE(error, '') error, COUNT(*) count, COUNT(DISTINCT device_id) devices,
      GROUP_CONCAT(DISTINCT app_version) versions, MAX(ts) last_seen, MIN(ts) first_seen, MAX(screen) screen
      FROM events ${sql} AND ${ERR} GROUP BY name, error ORDER BY count DESC LIMIT 200`, ...p);
  const perf = one(`SELECT ROUND(AVG(json_extract(props,'$.fps'))) avg_fps, MIN(json_extract(props,'$.fps')) min_fps,
      SUM(CASE WHEN name='freeze' THEN json_extract(props,'$.count') ELSE 0 END) freezes FROM events ${sql} AND category='performance'`, ...p);
  const startup = one(`SELECT ROUND(AVG(duration_ms)) avg_ms, MAX(duration_ms) max_ms FROM events ${sql} AND name='app_start'`, ...p);
  const byModel = rows(`SELECT COALESCE(json_extract(d.props,'$.model'),'unknown') model, COUNT(DISTINCT e.device_id) devices,
      SUM(CASE WHEN e.ok = 0 OR e.category='stability' THEN 1 ELSE 0 END) errors
      FROM events e LEFT JOIN (SELECT device_id, props FROM events WHERE name='device_info' GROUP BY device_id) d ON d.device_id = e.device_id
      ${where(q, 'e').sql} GROUP BY model ORDER BY errors DESC LIMIT 20`, ...where(q, 'e').p);
  return { groups, perf, startup, byModel };
}

function devices(q) {
  const { sql, p } = where(q);
  const list = rows(`SELECT device_id, MAX(user_id) user_id, MAX(app_version) app_version, MAX(platform) platform, MAX(country) country,
      COUNT(*) events, COUNT(DISTINCT session_id) sessions, SUM(CASE WHEN ${ERR} THEN 1 ELSE 0 END) errors,
      MIN(ts) first_seen, MAX(ts) last_seen FROM events ${sql} GROUP BY device_id ORDER BY last_seen DESC LIMIT 500`, ...p);
  const info = Object.fromEntries(rows(`SELECT device_id, props FROM events WHERE name='device_info' AND ts = (SELECT MAX(ts) FROM events e2 WHERE e2.device_id = events.device_id AND e2.name='device_info')`)
    .map(r => [r.device_id, parse(r.props)]));
  const sup = Object.fromEntries(rows('SELECT device_id, last_poll FROM support_devices').map(r => [r.device_id, r.last_poll]));
  return list.map(d => Object.assign(d, {
    info: info[d.device_id] || null, support: d.device_id in sup, support_last_poll: sup[d.device_id] || null,
    override: getOverride(d.device_id)
  }));
}

function deviceBreakdown(q) {
  const { sql, p } = where(q);
  const latest = `SELECT device_id, props FROM events ${sql} AND name='device_info' GROUP BY device_id`;
  const by = field => rows(`SELECT COALESCE(json_extract(props,'$.${field}'),'unknown') value, COUNT(*) devices FROM (${latest}) GROUP BY value ORDER BY devices DESC LIMIT 15`, ...p);
  return { model: by('model'), os_version: by('os_version'), network_type: by('network_type'), language: by('language'),
    webview_version: by('webview_version'), app_version: rows(`SELECT COALESCE(app_version,'unknown') value, COUNT(DISTINCT device_id) devices FROM events ${sql} GROUP BY app_version ORDER BY devices DESC`, ...p) };
}

function events(q) {
  const { sql, p } = where(q);
  const limit = Math.min(1000, num(q.limit) || 100), offset = num(q.offset) || 0;
  return rows(`SELECT * FROM events ${sql} ORDER BY ts ${q.order === 'asc' ? 'ASC' : 'DESC'} LIMIT ? OFFSET ?`, ...p, limit, offset)
    .map(e => Object.assign(e, { props: parse(e.props) }));
}

function toCsv(list) {
  const cols = ['iso_time', 'category', 'type', 'name', 'device_id', 'session_id', 'user_id', 'screen', 'app_version', 'platform', 'country', 'duration_ms', 'ok', 'error', 'props'];
  const esc = v => { const s = v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [cols.join(',')].concat(list.map(e => cols.map(c => esc(c === 'iso_time' ? new Date(e.ts).toISOString() : e[c])).join(','))).join('\n');
}

// ---------------- router ----------------
const ACTIONS = ['ping', 'get_state', 'get_logs', 'collect_device', 'flush', 'reload_config', 'reload_app', 'clear_cache', 'run_test'];

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x'); const q = Object.fromEntries(url.searchParams); const p = url.pathname;
  if (req.method === 'OPTIONS') return send(res, 204, '');
  try {
    if (req.method === 'GET' && (p === '/' || p === '/portal')) return send(res, 200, fs.readFileSync(path.join(__dirname, 'portal.html'), 'utf8'), 'text/html; charset=utf-8');
    if (p === '/health') return send(res, 200, { ok: true });
    if (p === '/api/sim-available') return send(res, 200, { available: !!APP_WEB_DIR });

    // The app's own web build, for the Simulator (same origin as the portal so it can be driven).
    if (req.method === 'GET' && (p === '/app' || p.startsWith('/app/'))) {
      if (!APP_WEB_DIR) return send(res, 404, 'Simulator not set up: start the server with APP_WEB_DIR=/path/to/your/www', 'text/plain');
      let rel = decodeURIComponent(p.slice(4)) || '/';
      if (rel.endsWith('/')) rel += 'index.html';
      const fp = path.resolve(APP_WEB_DIR, '.' + rel);
      if (!fp.startsWith(APP_WEB_DIR + path.sep) && fp !== APP_WEB_DIR) return send(res, 403, 'forbidden', 'text/plain');
      if (!fs.existsSync(fp) || !fs.statSync(fp).isFile()) return send(res, 404, 'not found', 'text/plain');
      res.writeHead(200, { 'Content-Type': MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      return fs.createReadStream(fp).pipe(res);
    }

    // ----- device endpoints -----
    if (p.startsWith('/v1/')) {
      if (!safeEq(q.key, APP_KEY)) return send(res, 401, { error: 'bad key' });
      if (req.method === 'POST' && p === '/v1/events') {
        const body = await readBody(req);
        return send(res, 200, { accepted: ingest(Array.isArray(body.events) ? body.events : [], req) });
      }
      if (req.method === 'GET' && p === '/v1/config') return send(res, 200, deviceConfig(q.device));
      if (req.method === 'GET' && p === '/v1/commands') {
        if (!q.device) return send(res, 400, { error: 'device required' });
        if (!one('SELECT 1 x FROM support_devices WHERE device_id = ?', q.device)) return send(res, 200, { commands: [] });
        db.prepare('UPDATE support_devices SET last_poll = ? WHERE device_id = ?').run(Date.now(), q.device);
        const cmds = rows("SELECT id, action, test FROM commands WHERE device_id = ? AND status = 'pending' ORDER BY created LIMIT 10", q.device);
        for (const c of cmds) db.prepare("UPDATE commands SET status = 'sent' WHERE id = ?").run(c.id);
        if (cmds.length) broadcast('cmd', { device_id: q.device, ids: cmds.map(c => c.id), status: 'sent' });
        return send(res, 200, { commands: cmds });
      }
      if (req.method === 'POST' && p === '/v1/commands/result') {
        const b = await readBody(req, 300_000);
        const c = one('SELECT * FROM commands WHERE id = ? AND device_id = ?', str(b.command_id, 64), q.device);
        if (!c) return send(res, 404, { error: 'unknown command' });
        db.prepare("UPDATE commands SET status='done', ok=?, result=?, duration_ms=?, done_at=? WHERE id=?")
          .run(b.ok ? 1 : 0, JSON.stringify(b.result ?? null).slice(0, 60000), num(b.duration_ms), Date.now(), c.id);
        broadcast('cmd', one('SELECT * FROM commands WHERE id = ?', c.id));
        return send(res, 200, { ok: true });
      }
      return send(res, 404, { error: 'not found' });
    }

    // ----- portal API (admin) -----
    if (p.startsWith('/api/')) {
      if (!safeEq(req.headers['x-admin-key'] || q.admin, ADMIN_KEY)) return send(res, 401, { error: 'bad admin key' });
      if (p === '/api/stream') {
        res.writeHead(200, Object.assign({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' }, CORS));
        res.write('retry: 3000\n\n'); streams.add(res); req.on('close', () => streams.delete(res)); return;
      }
      if (req.method === 'GET') {
        if (p === '/api/overview') return send(res, 200, overview(q));
        if (p === '/api/functions') return send(res, 200, functions(q));
        if (p === '/api/features') return send(res, 200, featureUsage(q));
        if (p === '/api/dropoff') return send(res, 200, dropoff(q));
        if (p === '/api/stability') return send(res, 200, stability(q));
        if (p === '/api/events') return send(res, 200, events(q));
        if (p === '/api/devices') return send(res, 200, devices(q));
        if (p === '/api/device-breakdown') return send(res, 200, deviceBreakdown(q));
        if (p === '/api/content') return send(res, 200, rows('SELECT * FROM content WHERE ts >= ? AND (? IS NULL OR device_id = ?) ORDER BY ts DESC LIMIT ?', num(q.since) || 0, q.device_id || null, q.device_id || null, Math.min(500, num(q.limit) || 100)));
        if (p === '/api/config') return send(res, 200, getConfig());
        if (p === '/api/sessions') {
          const { sql, p: pp } = where(q);
          return send(res, 200, rows(`SELECT session_id, device_id, MIN(ts) started, MAX(ts) ended, COUNT(*) events,
            SUM(CASE WHEN ${ERR} THEN 1 ELSE 0 END) errors, MAX(app_version) app_version FROM events ${sql} GROUP BY session_id ORDER BY started DESC LIMIT 200`, ...pp));
        }
        if (p === '/api/replay') {
          if (!q.session_id) return send(res, 400, { error: 'session_id required' });
          const evs = rows('SELECT * FROM events WHERE session_id = ? ORDER BY ts ASC LIMIT 5000', q.session_id).map(e => Object.assign(e, { props: parse(e.props) }));
          const content = Object.fromEntries(rows('SELECT * FROM content WHERE session_id = ?', q.session_id).map(c => [c.id, c]));
          for (const e of evs) if (e.type === 'input' && e.props.content_id && content[e.props.content_id]) {
            const c = content[e.props.content_id]; e.value = c.input; e.output = c.output;
          }
          const dev = devices({ device_id: evs[0] ? evs[0].device_id : '-', since: 0 })[0] || null;
          return send(res, 200, { events: evs, device: dev, config: dev ? deviceConfig(dev.device_id) : getConfig() });
        }
        if (p === '/api/commands') return send(res, 200, rows('SELECT * FROM commands WHERE (? IS NULL OR device_id = ?) ORDER BY created DESC LIMIT 100', q.device || null, q.device || null));
        if (p === '/api/files') {
          const out = {};
          for (const c of fs.readdirSync(path.join(DATA_DIR, 'by-category'))) {
            out[c] = fs.readdirSync(path.join(DATA_DIR, 'by-category', c)).sort().reverse().map(f => ({ file: f, bytes: fs.statSync(path.join(DATA_DIR, 'by-category', c, f)).size }));
          }
          return send(res, 200, out);
        }
        const fm = p.match(/^\/api\/files\/([a-z]+)\/(\d{4}-\d{2}-\d{2}\.jsonl)$/);
        if (fm && CATEGORIES.includes(fm[1])) {
          const fp = path.join(DATA_DIR, 'by-category', fm[1], fm[2]);
          if (!fs.existsSync(fp)) return send(res, 404, { error: 'no file' });
          return send(res, 200, fs.readFileSync(fp), 'application/x-ndjson', { 'Content-Disposition': `attachment; filename="the-word-${fm[1]}-${fm[2]}"` });
        }
        if (p === '/api/export.csv') {
          let all = [], off = 0;
          while (all.length < 200000) { const more = events(Object.assign({}, q, { limit: 1000, offset: off })); if (!more.length) break; all = all.concat(more); off += 1000; }
          return send(res, 200, toCsv(all), 'text/csv', { 'Content-Disposition': `attachment; filename="the-word-${q.category || 'all'}.csv"` });
        }
      }
      if (req.method === 'PUT' && p === '/api/config') return send(res, 200, setConfig(await readBody(req)));
      const m = p.match(/^\/api\/devices\/([^/]+)\/override$/);
      if (m && req.method === 'PUT') {
        const b = await readBody(req);
        const data = { features: b.features && typeof b.features === 'object' ? b.features : {}, debug: !!b.debug, note: str(b.note, 200) };
        if (!Object.keys(data.features).length && !data.debug) db.prepare('DELETE FROM device_overrides WHERE device_id = ?').run(m[1]);
        else db.prepare('INSERT INTO device_overrides(device_id, data) VALUES(?,?) ON CONFLICT(device_id) DO UPDATE SET data = excluded.data').run(m[1], JSON.stringify(data));
        // ask the device to pick the change up right away if it is in support mode
        if (one('SELECT 1 x FROM support_devices WHERE device_id = ?', m[1]))
          db.prepare("INSERT INTO commands(id, device_id, action, created, status) VALUES(?,?,?,?, 'pending')").run(crypto.randomUUID(), m[1], 'reload_config', Date.now());
        return send(res, 200, { ok: true });
      }
      if (req.method === 'POST' && p === '/api/commands') {
        const b = await readBody(req);
        if (!b.device_id || !ACTIONS.includes(b.action)) return send(res, 400, { error: 'device_id and a valid action required' });
        if (!one('SELECT 1 x FROM support_devices WHERE device_id = ?', b.device_id)) return send(res, 409, { error: 'This device has support mode turned off.' });
        const id = crypto.randomUUID();
        db.prepare("INSERT INTO commands(id, device_id, action, test, created, status) VALUES(?,?,?,?,?, 'pending')").run(id, b.device_id, b.action, str(b.test, 120), Date.now());
        return send(res, 200, { id });
      }
      if (req.method === 'DELETE' && p === '/api/all-data') {
        if (q.confirm !== 'DELETE EVERYTHING') return send(res, 400, { error: 'confirm=DELETE EVERYTHING required' });
        for (const t of ['events', 'content', 'catalog', 'commands', 'support_devices', 'device_overrides']) db.exec(`DELETE FROM ${t}`);
        fs.rmSync(path.join(DATA_DIR, 'by-category'), { recursive: true, force: true });
        fs.mkdirSync(path.join(DATA_DIR, 'by-category'), { recursive: true });
        db.exec('VACUUM');
        return send(res, 200, { ok: true });
      }
      if (req.method === 'DELETE' && p === '/api/device-data') {
        if (!q.device_id) return send(res, 400, { error: 'device_id required' });
        const a = db.prepare('DELETE FROM events WHERE device_id = ?').run(q.device_id).changes;
        const b = db.prepare('DELETE FROM content WHERE device_id = ?').run(q.device_id).changes;
        db.prepare('DELETE FROM device_overrides WHERE device_id = ?').run(q.device_id);
        db.prepare('DELETE FROM commands WHERE device_id = ?').run(q.device_id);
        // also scrub the per-category files
        for (const c of fs.readdirSync(path.join(DATA_DIR, 'by-category'))) for (const f of fs.readdirSync(path.join(DATA_DIR, 'by-category', c))) {
          const fp = path.join(DATA_DIR, 'by-category', c, f);
          const kept = fs.readFileSync(fp, 'utf8').split('\n').filter(l => l && !l.includes(`"device_id":"${q.device_id}"`));
          fs.writeFileSync(fp, kept.length ? kept.join('\n') + '\n' : '');
        }
        return send(res, 200, { deleted_events: a, deleted_content: b });
      }
      return send(res, 404, { error: 'not found' });
    }
    send(res, 404, { error: 'not found' });
  } catch (err) {
    console.error(err);
    send(res, 400, { error: err.message });
  }
});

// ---------------- retention ----------------
function prune() {
  const cut = Date.now() - RETENTION_DAYS * 86400000;
  db.prepare('DELETE FROM events WHERE ts < ?').run(cut);
  db.prepare('DELETE FROM content WHERE ts < ?').run(Date.now() - CONTENT_DAYS * 86400000);
  db.prepare('DELETE FROM commands WHERE created < ?').run(Date.now() - 7 * 86400000);
  const root = path.join(DATA_DIR, 'by-category');
  for (const c of fs.readdirSync(root)) for (const f of fs.readdirSync(path.join(root, c))) {
    const days = c === 'content' ? CONTENT_DAYS : RETENTION_DAYS;
    if (f.slice(0, 10) < day(Date.now() - days * 86400000)) fs.unlinkSync(path.join(root, c, f));
  }
}
prune(); setInterval(prune, 3600000);

server.listen(PORT, () => console.log(`The Word analytics server on http://localhost:${PORT}  — portal at /`));
