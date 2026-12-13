import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { CACHE_DIR } from "../config.js";

const require = createRequire(import.meta.url);

export interface CachedScriptRow {
  placeId: number;
  scriptHash: string;
  debugId: string;
  path: string;
  source: string;
  sourceHash: string;
  updatedAt: number;
}

export interface CacheStats {
  enabled: boolean;
  backend: "sqlite" | "memory";
  dbPath: string | null;
  dbSizeBytes: number;
  scriptCount: number;
  embeddingCount: number;
}

interface SqliteStatement {
  run(...params: unknown[]): { changes: number };
  get(...params: unknown[]): Record<string, unknown> | undefined;
  all(...params: unknown[]): Array<Record<string, unknown>>;
}

interface SqliteDatabase {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
  close(): void;
}

let dbInstance: SqliteDatabase | null | undefined;
let dbPathResolved: string | null = null;

const memoryScripts = new Map<string, CachedScriptRow>();
const memoryEmbeddings = new Map<string, { embedding: number[]; updatedAt: number }>();

function getDbPath(): string {
  return path.join(CACHE_DIR, "roblox-mcp-cache.sqlite");
}

function getDb(): SqliteDatabase | null {
  if (dbInstance !== undefined) return dbInstance;

  const targetPath = getDbPath();
  if (dbPathResolved !== targetPath) {
    dbPathResolved = targetPath;
  }

  try {
    const sqliteMod = require("node:sqlite") as {
      DatabaseSync: new (filePath: string) => SqliteDatabase;
    };
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    const db = new sqliteMod.DatabaseSync(targetPath);
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA temp_store = MEMORY;
      CREATE TABLE IF NOT EXISTS script_sources_cache (
        place_id INTEGER NOT NULL,
        script_hash TEXT NOT NULL,
        debug_id TEXT NOT NULL,
        path TEXT NOT NULL,
        source TEXT NOT NULL,
        source_hash TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (place_id, script_hash)
      );
      CREATE INDEX IF NOT EXISTS idx_scripts_place_updated
        ON script_sources_cache(place_id, updated_at DESC);
      CREATE TABLE IF NOT EXISTS semantic_embeddings_cache (
        cache_key TEXT PRIMARY KEY,
        embedding_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
    dbInstance = db;
  } catch (err) {
    console.error("[Cache] node:sqlite unavailable, using in-memory cache:", (err as Error).message);
    dbInstance = null;
  }
  return dbInstance;
}

export function resetCacheConnectionForTests(): void {
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {
      // ignore
    }
  }
  dbInstance = undefined;
  dbPathResolved = null;
  memoryScripts.clear();
  memoryEmbeddings.clear();
}

export function putCachedScriptSources(
  placeId: number,
  entries: Array<{
    scriptHash?: string;
    debugId: string;
    path: string;
    source: string;
    sourceHash: string;
    updatedAt: number;
  }>
): void {
  if (!Number.isSafeInteger(placeId) || placeId <= 0) return;
  const valid = entries.filter((e) => typeof e.scriptHash === "string" && e.scriptHash.length > 0);
  if (valid.length === 0) return;

  const db = getDb();
  if (!db) {
    for (const item of valid) {
      memoryScripts.set(`${placeId}:${item.scriptHash}`, {
        placeId,
        scriptHash: item.scriptHash!,
        debugId: item.debugId,
        path: item.path,
        source: item.source,
        sourceHash: item.sourceHash,
        updatedAt: item.updatedAt,
      });
    }
    return;
  }

  const stmt = db.prepare(`
    INSERT INTO script_sources_cache (place_id, script_hash, debug_id, path, source, source_hash, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(place_id, script_hash) DO UPDATE SET
      debug_id = excluded.debug_id,
      path = excluded.path,
      source = excluded.source,
      source_hash = excluded.source_hash,
      updated_at = excluded.updated_at
  `);

  db.exec("BEGIN IMMEDIATE");
  try {
    for (const item of valid) {
      stmt.run(
        placeId,
        item.scriptHash!,
        item.debugId,
        item.path,
        item.source,
        item.sourceHash,
        item.updatedAt
      );
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function getCachedScriptSourcesByHashFromDisk(
  placeId: number,
  scriptHashes: string[]
): CachedScriptRow[] {
  if (!Number.isSafeInteger(placeId) || placeId <= 0 || scriptHashes.length === 0) return [];

  const db = getDb();
  if (!db) {
    const out: CachedScriptRow[] = [];
    for (const hash of scriptHashes) {
      const row = memoryScripts.get(`${placeId}:${hash}`);
      if (row) out.push(row);
    }
    return out;
  }

  const stmt = db.prepare(`
    SELECT place_id, script_hash, debug_id, path, source, source_hash, updated_at
    FROM script_sources_cache
    WHERE place_id = ? AND script_hash = ?
  `);

  const out: CachedScriptRow[] = [];
  for (const hash of scriptHashes) {
    const row = stmt.get(placeId, hash);
    if (!row) continue;
    out.push({
      placeId: Number(row.place_id),
      scriptHash: String(row.script_hash),
      debugId: String(row.debug_id),
      path: String(row.path),
      source: String(row.source),
      sourceHash: String(row.source_hash),
      updatedAt: Number(row.updated_at),
    });
  }
  return out;
}

export function getCachedEmbeddingSync(key: string): number[] | undefined {
  const db = getDb();
  if (!db) {
    return memoryEmbeddings.get(key)?.embedding;
  }
  const row = db
    .prepare("SELECT embedding_json FROM semantic_embeddings_cache WHERE cache_key = ?")
    .get(key);
  if (!row || typeof row.embedding_json !== "string") return undefined;
  try {
    const parsed = JSON.parse(row.embedding_json) as unknown;
    return Array.isArray(parsed) && parsed.every((n) => typeof n === "number")
      ? (parsed as number[])
      : undefined;
  } catch {
    return undefined;
  }
}

export function putCachedEmbeddingsSync(
  vectors: Array<{ key: string; embedding: number[] }>
): void {
  if (vectors.length === 0) return;
  const updatedAt = Date.now();
  const db = getDb();
  if (!db) {
    for (const v of vectors) {
      memoryEmbeddings.set(v.key, { embedding: v.embedding, updatedAt });
    }
    return;
  }

  const stmt = db.prepare(`
    INSERT INTO semantic_embeddings_cache (cache_key, embedding_json, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(cache_key) DO UPDATE SET
      embedding_json = excluded.embedding_json,
      updated_at = excluded.updated_at
  `);

  db.exec("BEGIN IMMEDIATE");
  try {
    for (const v of vectors) {
      stmt.run(v.key, JSON.stringify(v.embedding), updatedAt);
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function clearCachedEmbeddingsSync(): void {
  memoryEmbeddings.clear();
  const db = getDb();
  if (db) {
    db.exec("DELETE FROM semantic_embeddings_cache");
  }
}

export function clearCachedScriptsSync(placeId?: number): void {
  if (placeId === undefined) {
    memoryScripts.clear();
    const db = getDb();
    if (db) db.exec("DELETE FROM script_sources_cache");
    return;
  }
  for (const key of memoryScripts.keys()) {
    if (key.startsWith(`${placeId}:`)) memoryScripts.delete(key);
  }
  const db = getDb();
  if (db) {
    db.prepare("DELETE FROM script_sources_cache WHERE place_id = ?").run(placeId);
  }
}

export function getCacheStats(): CacheStats {
  const db = getDb();
  if (!db) {
    return {
      enabled: true,
      backend: "memory",
      dbPath: null,
      dbSizeBytes: 0,
      scriptCount: memoryScripts.size,
      embeddingCount: memoryEmbeddings.size,
    };
  }

  const scriptRow = db.prepare("SELECT COUNT(*) AS count FROM script_sources_cache").get();
  const embRow = db.prepare("SELECT COUNT(*) AS count FROM semantic_embeddings_cache").get();
  let dbSizeBytes = 0;
  try {
    if (dbPathResolved) {
      dbSizeBytes = fs.statSync(dbPathResolved).size;
    }
  } catch {
    dbSizeBytes = 0;
  }

  return {
    enabled: true,
    backend: "sqlite",
    dbPath: dbPathResolved,
    dbSizeBytes,
    scriptCount: Number(scriptRow?.count ?? 0),
    embeddingCount: Number(embRow?.count ?? 0),
  };
}
