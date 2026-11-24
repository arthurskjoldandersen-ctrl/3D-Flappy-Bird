/**
 * ============================================================================
 * 3D FLAPPY BIRD ONLINE — CLOUDFLARE WORKERS + SQLITE DURABLE OBJECT ENTRY
 * ============================================================================
 * Runs the full authoritative Node.js game API (`src/routes/apiRoutes.js` +
 * `src/services/database.js` + 60Hz anti-cheat + duels + chat + /database)
 * on Cloudflare Workers Free Plan using:
 *   1. Static Assets (`public/`) served directly from Cloudflare's edge
 *   2. Singleton SQLite-backed Durable Object (`FlappyGameServerDO`) for
 *      authoritative live state & ultra-low-row-write SQLite persistence
 * ============================================================================
 */

import { DurableObject } from 'cloudflare:workers';
import database from './services/database.js';
import apiRoutes from './routes/apiRoutes.js';

// 1.2 MB chars per SQLite row (safely under Cloudflare SQLite's 2 MB cell cap even with UTF-8).
// Keeps `core` (~390 KB) = 1 single row and `runs` (~890 KB) = 1 single row!
const CHUNK_SIZE = 1200 * 1024;
const QUOTA_RETRY_COOLDOWN_MS = 5 * 60 * 1000;

function splitChunks(str, size = CHUNK_SIZE) {
  if (!str) return [''];
  const chunks = [];
  for (let i = 0; i < str.length; i += size) {
    chunks.push(str.slice(i, i + size));
  }
  return chunks;
}

function isQuotaLimitError(err) {
  const msg = String((err && err.message) || err || '').toLowerCase();
  return msg.includes('exceeded allowed rows written') ||
    msg.includes('exceeded allowed rows read') ||
    msg.includes('sqlite_full') ||
    msg.includes('storage quota') ||
    msg.includes('free tier');
}

function jsonErrorResponse(status, message, extra = null) {
  const payload = extra && typeof extra === 'object' ? { error: message, ...extra } : { error: message };
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    }
  });
}

export class FlappyGameServerDO extends DurableObject {
  constructor(ctx, env) {
    // IMPORTANT: `super(ctx, env)` initializes read-only `this.ctx` and `this.env` getters on DurableObject.
    // Never assign `this.ctx = ctx` or `this.env = env` here — doing so throws TypeError (Cloudflare Error 1101)!
    super(ctx, env);
    this._lastDuelTickAt = 0;
    this._lastGiveawayTickAt = 0;
    this._lastLbPeriodTickAt = 0;
    this._initialized = false;
    this._initError = null;
    this._writeQuotaBlockedUntil = 0;
    this._tables = new Set();
    this._lastSavedCoreJson = null;
    this._lastSavedRunsJson = null;
    this._lastCoreChunkCount = -1;
    this._lastRunsChunkCount = -1;
    this._lastMediaChunkCounts = new Map();

    try {
      this._ensureInitialized();
    } catch (err) {
      this._initError = err;
      console.error('FlappyGameServerDO constructor init error:', err && err.stack ? err.stack : err);
    }
  }

  _isWriteQuotaBlocked() {
    if (!this._writeQuotaBlockedUntil) return false;
    if (Date.now() >= this._writeQuotaBlockedUntil) {
      this._writeQuotaBlockedUntil = 0;
      return false;
    }
    return true;
  }

  _markWriteQuotaBlocked(err) {
    this._writeQuotaBlockedUntil = Date.now() + QUOTA_RETRY_COOLDOWN_MS;
    globalThis.__FLAPPY_CF_WRITE_LIMITED__ = true;
    console.warn(
      '⚠️ Cloudflare Durable Object daily write quota reached — serving from in-memory state (reads still work; writes auto-retry in 5m / reset at 00:00 UTC):',
      (err && err.message) || err
    );
  }

  _refreshExistingTables(sql) {
    try {
      const rows = sql.exec("SELECT name FROM sqlite_master WHERE type = 'table'").toArray();
      this._tables = new Set((rows || []).map(r => r && r.name).filter(Boolean));
    } catch (_) {
      this._tables = new Set();
    }
  }

  _ensureTable(sql, tableName, ddlSql) {
    if (this._tables.has(tableName)) return true;
    if (this._isWriteQuotaBlocked()) return false;
    try {
      sql.exec(ddlSql);
      this._tables.add(tableName);
      return true;
    } catch (err) {
      if (isQuotaLimitError(err)) {
        this._markWriteQuotaBlocked(err);
        return false;
      }
      throw err;
    }
  }

  _ensureInitialized() {
    if (this._initialized) return;
    const env = this.env;
    if (env && env.SESSION_SECRET && typeof process !== 'undefined' && process.env && !process.env.SESSION_SECRET) {
      process.env.SESSION_SECRET = String(env.SESSION_SECRET);
    }

    const storage = this.ctx && this.ctx.storage;
    const sql = storage && storage.sql;
    if (!sql || typeof sql.exec !== 'function') {
      throw new Error(
        'SQLite Durable Object storage is unavailable on FLAPPY_GAME_DO. Ensure wrangler.jsonc defines migrations with "new_sqlite_classes": ["FlappyGameServerDO"].'
      );
    }

    // READ-ONLY check first (0 rows written on existing DOs — prevents boot crash if write quota is hit!)
    this._refreshExistingTables(sql);

    // Only create tables that do not already exist
    this._ensureTable(sql, 'db_sections', 'CREATE TABLE IF NOT EXISTS db_sections (sec TEXT NOT NULL, idx INTEGER NOT NULL, chunk TEXT NOT NULL, PRIMARY KEY (sec, idx))');
    this._ensureTable(sql, 'db_chunks', 'CREATE TABLE IF NOT EXISTS db_chunks (idx INTEGER PRIMARY KEY, chunk TEXT NOT NULL)');
    this._ensureTable(sql, 'user_media_meta', 'CREATE TABLE IF NOT EXISTS user_media_meta (u_key TEXT PRIMARY KEY, version INTEGER NOT NULL)');
    this._ensureTable(sql, 'user_media_chunks', 'CREATE TABLE IF NOT EXISTS user_media_chunks (u_key TEXT NOT NULL, idx INTEGER NOT NULL, chunk TEXT NOT NULL, PRIMARY KEY (u_key, idx))');

    this._installStorageBridge();
    database.loadDatabase(false);
    this._initialized = true;
    this._initError = null;
  }

  _installStorageBridge() {
    const storage = this.ctx.storage;
    const sql = storage.sql;

    globalThis.__FLAPPY_CF_WORKER__ = true;
    globalThis.__FLAPPY_CF_WRITE_LIMITED__ = this._isWriteQuotaBlocked();
    globalThis.__FLAPPY_CF_STORAGE__ = {
      isWriteLimited: () => this._isWriteQuotaBlocked(),
      loadDbSections: () => {
        if (!this._tables.has('db_sections')) return null;
        const coreRows = sql.exec("SELECT chunk FROM db_sections WHERE sec = 'core' ORDER BY idx ASC").toArray();
        if (!coreRows || coreRows.length === 0) return null;
        const runsRows = sql.exec("SELECT chunk FROM db_sections WHERE sec = 'runs' ORDER BY idx ASC").toArray();
        const coreJson = coreRows.map(r => r.chunk).join('');
        const runsJson = (runsRows && runsRows.length > 0) ? runsRows.map(r => r.chunk).join('') : null;
        this._lastSavedCoreJson = coreJson;
        this._lastCoreChunkCount = coreRows.length;
        if (runsJson !== null) {
          this._lastSavedRunsJson = runsJson;
          this._lastRunsChunkCount = runsRows.length;
        }
        return { coreJson, runsJson };
      },
      saveDbSections: (coreJsonStr, runsJsonStr = null) => {
        if (this._isWriteQuotaBlocked()) return false;
        const needCore = typeof coreJsonStr === 'string' && coreJsonStr.length >= 20 && coreJsonStr !== this._lastSavedCoreJson;
        const needRuns = typeof runsJsonStr === 'string' && runsJsonStr.length >= 2 && runsJsonStr !== this._lastSavedRunsJson;
        if (!needCore && !needRuns) return true;

        if (!this._ensureTable(sql, 'db_sections', 'CREATE TABLE IF NOT EXISTS db_sections (sec TEXT NOT NULL, idx INTEGER NOT NULL, chunk TEXT NOT NULL, PRIMARY KEY (sec, idx))')) {
          return false;
        }

        const coreChunks = needCore ? splitChunks(coreJsonStr) : null;
        const runsChunks = needRuns ? splitChunks(runsJsonStr) : null;
        try {
          storage.transactionSync(() => {
            if (coreChunks !== null) {
              for (let i = 0; i < coreChunks.length; i++) {
                sql.exec("INSERT OR REPLACE INTO db_sections (sec, idx, chunk) VALUES ('core', ?, ?)", i, coreChunks[i]);
              }
              if (this._lastCoreChunkCount < 0 || this._lastCoreChunkCount > coreChunks.length) {
                sql.exec("DELETE FROM db_sections WHERE sec = 'core' AND idx >= ?", coreChunks.length);
              }
            }
            if (runsChunks !== null) {
              for (let i = 0; i < runsChunks.length; i++) {
                sql.exec("INSERT OR REPLACE INTO db_sections (sec, idx, chunk) VALUES ('runs', ?, ?)", i, runsChunks[i]);
              }
              if (this._lastRunsChunkCount < 0 || this._lastRunsChunkCount > runsChunks.length) {
                sql.exec("DELETE FROM db_sections WHERE sec = 'runs' AND idx >= ?", runsChunks.length);
              }
            }
          });
          if (coreChunks !== null) {
            this._lastSavedCoreJson = coreJsonStr;
            this._lastCoreChunkCount = coreChunks.length;
          }
          if (runsChunks !== null) {
            this._lastSavedRunsJson = runsJsonStr;
            this._lastRunsChunkCount = runsChunks.length;
          }
          globalThis.__FLAPPY_CF_WRITE_LIMITED__ = false;
          return true;
        } catch (err) {
          if (isQuotaLimitError(err)) {
            this._markWriteQuotaBlocked(err);
            return false;
          }
          throw err;
        }
      },
      loadDb: () => {
        if (!this._tables.has('db_chunks')) return null;
        const rows = sql.exec('SELECT chunk FROM db_chunks ORDER BY idx ASC').toArray();
        if (!rows || rows.length === 0) return null;
        return rows.map(r => r.chunk).join('');
      },
      saveDb: (jsonStr) => {
        if (this._isWriteQuotaBlocked()) return false;
        if (!this._ensureTable(sql, 'db_chunks', 'CREATE TABLE IF NOT EXISTS db_chunks (idx INTEGER PRIMARY KEY, chunk TEXT NOT NULL)')) {
          return false;
        }
        const chunks = splitChunks(jsonStr);
        try {
          storage.transactionSync(() => {
            for (let i = 0; i < chunks.length; i++) {
              sql.exec('INSERT OR REPLACE INTO db_chunks (idx, chunk) VALUES (?, ?)', i, chunks[i]);
            }
            sql.exec('DELETE FROM db_chunks WHERE idx >= ?', chunks.length);
          });
          globalThis.__FLAPPY_CF_WRITE_LIMITED__ = false;
          return true;
        } catch (err) {
          if (isQuotaLimitError(err)) {
            this._markWriteQuotaBlocked(err);
            return false;
          }
          throw err;
        }
      },
      loadUserMedia: (uKey) => {
        if (!this._tables.has('user_media_chunks')) return null;
        const key = String(uKey || '').toLowerCase();
        const rows = sql.exec(
          'SELECT chunk FROM user_media_chunks WHERE u_key = ? ORDER BY idx ASC',
          key
        ).toArray();
        if (!rows || rows.length === 0) return null;
        this._lastMediaChunkCounts.set(key, rows.length);
        return rows.map(r => r.chunk).join('');
      },
      saveUserMedia: (uKey, version, jsonPayload) => {
        if (this._isWriteQuotaBlocked()) return false;
        if (
          !this._ensureTable(sql, 'user_media_chunks', 'CREATE TABLE IF NOT EXISTS user_media_chunks (u_key TEXT NOT NULL, idx INTEGER NOT NULL, chunk TEXT NOT NULL, PRIMARY KEY (u_key, idx))') ||
          !this._ensureTable(sql, 'user_media_meta', 'CREATE TABLE IF NOT EXISTS user_media_meta (u_key TEXT PRIMARY KEY, version INTEGER NOT NULL)')
        ) {
          return false;
        }
        const key = String(uKey || '').toLowerCase();
        const ver = Number(version) || 1;
        const chunks = splitChunks(jsonPayload);
        const prevCount = this._lastMediaChunkCounts.has(key) ? this._lastMediaChunkCounts.get(key) : -1;
        try {
          storage.transactionSync(() => {
            for (let i = 0; i < chunks.length; i++) {
              sql.exec(
                'INSERT OR REPLACE INTO user_media_chunks (u_key, idx, chunk) VALUES (?, ?, ?)',
                key,
                i,
                chunks[i]
              );
            }
            if (prevCount < 0 || prevCount > chunks.length) {
              sql.exec('DELETE FROM user_media_chunks WHERE u_key = ? AND idx >= ?', key, chunks.length);
            }
            sql.exec(
              'INSERT OR REPLACE INTO user_media_meta (u_key, version) VALUES (?, ?)',
              key,
              ver
            );
          });
          this._lastMediaChunkCounts.set(key, chunks.length);
          globalThis.__FLAPPY_CF_WRITE_LIMITED__ = false;
          return true;
        } catch (err) {
          if (isQuotaLimitError(err)) {
            this._markWriteQuotaBlocked(err);
            return false;
          }
          throw err;
        }
      }
    };
  }

  _runMaintenanceTicks() {
    const now = Date.now();
    if (now - this._lastDuelTickAt >= 250) {
      this._lastDuelTickAt = now;
      try {
        if (typeof apiRoutes.runBackgroundCleanupTick === 'function') {
          apiRoutes.runBackgroundCleanupTick();
        }
      } catch (_) {}
    }
    if (now - this._lastGiveawayTickAt >= 1500) {
      this._lastGiveawayTickAt = now;
      try {
        if (typeof database.settleExpiredGiveaways === 'function') {
          database.settleExpiredGiveaways(now);
        }
      } catch (_) {}
    }
    if (now - this._lastLbPeriodTickAt >= 60 * 1000) {
      this._lastLbPeriodTickAt = now;
      try {
        if (typeof database.settleCompletedLeaderboardPeriods === 'function') {
          database.settleCompletedLeaderboardPeriods(now, { saveOnAward: true });
        }
      } catch (_) {}
    }
  }

  async fetch(request) {
    try {
      if (!this._initialized) {
        try {
          this._ensureInitialized();
        } catch (initErr) {
          this._initError = initErr;
          console.error('FlappyGameServerDO init failed:', initErr && initErr.stack ? initErr.stack : initErr);
          return jsonErrorResponse(500, 'Durable Object initialization failed: ' + ((initErr && initErr.message) || String(initErr)));
        }
      }

      // Re-ensure bridge points to this DO's SQLite handle
      this._installStorageBridge();
      this._runMaintenanceTicks();

      if (request.method === 'OPTIONS') {
        return new Response(null, {
          status: 204,
          headers: {
            'Access-Control-Allow-Origin': request.headers.get('origin') || '*',
            'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Admin-User, X-Device-Id, X-Device-Fingerprint, X-Ban-Token, X-Known-Accounts, X-Cookie-Consent',
            'Access-Control-Allow-Credentials': 'true',
            'Cache-Control': 'no-store'
          }
        });
      }

      const url = new URL(request.url);
      const pathname = url.pathname;

      // Build Node-compatible headers (skip manual gzip so Cloudflare Edge handles Brotli/Gzip cleanly)
      const headersObj = {};
      for (const [k, v] of request.headers.entries()) {
        headersObj[k.toLowerCase()] = v;
      }
      headersObj['accept-encoding'] = 'identity';
      if (!headersObj['host']) {
        headersObj['host'] = url.host;
      }

      // Read body upfront for write methods (up to 15 MB for HD drawings / 30 FPS videos / DB recovery imports)
      let rawBody = '';
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        try {
          rawBody = await request.text();
          if (rawBody.length > 15 * 1024 * 1024) {
            return jsonErrorResponse(413, 'Payload too large');
          }
        } catch (_) {
          return jsonErrorResponse(400, 'Failed to read request body');
        }
      }

      const remoteIp = headersObj['cf-connecting-ip'] || headersObj['x-forwarded-for'] || '0.0.0.0';
      const nodeReq = {
        method: request.method,
        url: url.pathname + url.search,
        headers: headersObj,
        socket: { remoteAddress: remoteIp },
        _rawBody: rawBody,
        on: () => {},
        destroy: () => {}
      };

      let responseStatus = 200;
      let responseHeadersObj = {};
      let responseBody = '';
      let resolved = false;
      let resolveDone = null;
      const donePromise = new Promise((resolve) => { resolveDone = resolve; });

      const nodeRes = {
        headersSent: false,
        writableEnded: false,
        destroyed: false,
        _acceptGzip: false,
        on: () => {},
        writeHead(code, hdrs) {
          responseStatus = code;
          responseHeadersObj = hdrs || {};
          this.headersSent = true;
        },
        end(chunk) {
          if (resolved) return;
          resolved = true;
          this.writableEnded = true;
          if (chunk !== undefined && chunk !== null) {
            responseBody = chunk;
          }
          if (resolveDone) resolveDone();
        }
      };

      try {
        await apiRoutes.handleApiRequest(nodeReq, nodeRes, pathname, 443);
        if (!resolved) {
          await Promise.race([
            donePromise,
            new Promise((_, rej) => setTimeout(() => rej(new Error('API response timeout')), 15000))
          ]);
        }
      } catch (err) {
        console.error('API route error on ' + pathname + ':', err && err.stack ? err.stack : err);
        if (!resolved) {
          return jsonErrorResponse(500, (err && err.message) || 'Internal server error');
        }
      } finally {
        // Coalesced single SQLite flush per request (0 rows written on read-only endpoints!)
        try {
          if (typeof database.flushCfDatabaseIfDirty === 'function') {
            database.flushCfDatabaseIfDirty();
          }
        } catch (flushErr) {
          console.error('Cloudflare SQLite flush error:', flushErr && flushErr.message ? flushErr.message : flushErr);
        }
      }

      const outHeaders = new Headers();
      for (const [key, val] of Object.entries(responseHeadersObj)) {
        if (val === undefined || val === null) continue;
        if (Array.isArray(val)) {
          for (const item of val) {
            if (item !== undefined && item !== null) outHeaders.append(key, String(item));
          }
        } else {
          outHeaders.set(key, String(val));
        }
      }
      if (!outHeaders.has('Content-Type')) {
        outHeaders.set('Content-Type', 'application/json; charset=utf-8');
      }

      return new Response(request.method === 'HEAD' ? null : responseBody, {
        status: responseStatus,
        headers: outHeaders
      });
    } catch (fatalErr) {
      console.error('FlappyGameServerDO fatal fetch error:', fatalErr && fatalErr.stack ? fatalErr.stack : fatalErr);
      return jsonErrorResponse(500, 'Durable Object error: ' + ((fatalErr && fatalErr.message) || String(fatalErr)));
    }
  }
}

export default {
  async fetch(request, env, ctx) {
    try {
      const url = new URL(request.url);
      const pathname = url.pathname;

      // 1. All /api/* endpoints run on our singleton SQLite Durable Object
      if (pathname.startsWith('/api/')) {
        if (!env || !env.FLAPPY_GAME_DO) {
          return jsonErrorResponse(500, 'Server storage binding (FLAPPY_GAME_DO) is not configured.');
        }

        // Edge-cache public GET /api/leaderboard responses for 12s so concurrent players
        // share one Durable Object read instead of burning DO quota on every poll.
        const hasBanSignal = Boolean(
          request.headers.get('x-ban-token') ||
          (request.headers.get('cookie') || '').includes('f3d_ban=')
        );
        const canEdgeCache = (
          request.method === 'GET' &&
          pathname === '/api/leaderboard' &&
          !hasBanSignal
        );
        const edgeCache = (canEdgeCache && typeof caches !== 'undefined' && caches && caches.default)
          ? caches.default
          : null;
        const cacheKey = edgeCache
          ? new Request(`${url.origin}${pathname}${url.search}`, { method: 'GET' })
          : null;

        if (edgeCache && cacheKey) {
          try {
            const cached = await edgeCache.match(cacheKey);
            if (cached) {
              return cached;
            }
          } catch (_) {}
        }

        const id = env.FLAPPY_GAME_DO.idFromName('global-flappy-server');
        const stub = env.FLAPPY_GAME_DO.get(id);
        const doResponse = await stub.fetch(request);

        if (canEdgeCache && doResponse && doResponse.status === 200) {
          const cachedHeaders = new Headers(doResponse.headers);
          cachedHeaders.set('Cache-Control', 'public, max-age=8, s-maxage=12');
          const clientRes = new Response(doResponse.body, {
            status: doResponse.status,
            statusText: doResponse.statusText,
            headers: cachedHeaders
          });
          if (edgeCache && cacheKey) {
            try {
              const cachePutPromise = edgeCache.put(cacheKey, clientRes.clone()).catch(() => {});
              if (ctx && typeof ctx.waitUntil === 'function') {
                ctx.waitUntil(cachePutPromise);
              } else {
                await cachePutPromise;
              }
            } catch (_) {}
          }
          return clientRes;
        }

        return doResponse;
      }

      // 2. Serve Live Database Manager UI at /database or /database/
      if ((request.method === 'GET' || request.method === 'HEAD') && (pathname === '/database' || pathname === '/database/')) {
        if (env && env.ASSETS) {
          const adminUrl = new URL('/admin-db.html', url.origin);
          const assetRes = await env.ASSETS.fetch(new Request(adminUrl.toString(), request));
          const headers = new Headers(assetRes.headers);
          headers.set('Cache-Control', 'no-cache');
          return new Response(assetRes.body, {
            status: assetRes.status,
            statusText: assetRes.statusText,
            headers
          });
        }
      }

      // 3. Serve static frontend files from public/ via Workers Static Assets
      if (env && env.ASSETS) {
        return await env.ASSETS.fetch(request);
      }

      return jsonErrorResponse(404, 'Not found: ' + pathname);
    } catch (workerErr) {
      console.error('Worker entry fetch error:', workerErr && workerErr.stack ? workerErr.stack : workerErr);
      return jsonErrorResponse(500, 'Worker error: ' + ((workerErr && workerErr.message) || String(workerErr)));
    }
  }
};
