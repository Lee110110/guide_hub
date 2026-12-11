import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

export type DB = Database.Database;

export function openDb(dbFile?: string): DB {
  const file = dbFile || config.dbFile;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  const schemaPath = path.join(import.meta.dirname, 'schema.sql');
  db.exec(fs.readFileSync(schemaPath, 'utf8'));
  migrate(db);
  return db;
}

/** 轻量迁移：schema.sql 只对新建库生效，已有库在此补列/回填 */
function migrate(db: DB): void {
  const hasColumn = (table: string, column: string) =>
    (db.prepare(`PRAGMA table_info(${table})`).all() as any[]).some((c) => c.name === column);
  if (!hasColumn('bindings', 'visitor_id')) {
    db.exec('ALTER TABLE bindings ADD COLUMN visitor_id TEXT');
  }
  if (!hasColumn('rule_versions', 'guide_id')) {
    db.exec('ALTER TABLE rule_versions ADD COLUMN guide_id INTEGER');
  }
  if (!hasColumn('rule_versions', 'attribute_days')) {
    db.exec('ALTER TABLE rule_versions ADD COLUMN attribute_days INTEGER');
  }
  if (!hasColumn('guide_accounts', 'wx_openid')) {
    db.exec('ALTER TABLE guide_accounts ADD COLUMN wx_openid TEXT');
    db.exec('ALTER TABLE guide_accounts ADD COLUMN wx_name TEXT');
    db.exec('ALTER TABLE guide_accounts ADD COLUMN wx_bound_at INTEGER');
  }
  // 回填：历史绑定的访客 ID 记录在依据文本里（首次扫码（访客 xxx，时间，导游码）），解析出来便于按访客反查
  const rows = db
    .prepare("SELECT id, source_ref FROM bindings WHERE visitor_id IS NULL AND source_ref LIKE '首次扫码（访客 %'")
    .all() as any[];
  const upd = db.prepare('UPDATE bindings SET visitor_id = ? WHERE id = ?');
  for (const r of rows) {
    const m = /^首次扫码（访客 ([^，]+)，/.exec(r.source_ref || '');
    if (m) upd.run(m[1], r.id);
  }
  // 一次性导入：已有绑定但注册事件为空（功能上线前的存库），注册时间以绑定时间近似
  const regCount = (db.prepare('SELECT COUNT(*) AS n FROM registration_events').get() as any).n;
  if (regCount === 0) {
    db.prepare(
      `INSERT OR IGNORE INTO registration_events (guide_id, user_id, visitor_id, ts)
       SELECT b.guide_id, b.user_id, b.visitor_id, b.bound_at FROM bindings b`
    ).run();
  }
}

export function tx<T>(db: DB, fn: () => T): T {
  return db.transaction(fn)();
}

/** 余额行不存在时补零行（幂等） */
export function ensureBalance(db: DB, guideId: number): void {
  db.prepare(
    'INSERT OR IGNORE INTO guide_balances (guide_id, updated_at) VALUES (?, ?)'
  ).run(guideId, Date.now());
}

export function getBalance(db: DB, guideId: number) {
  ensureBalance(db, guideId);
  return db.prepare('SELECT * FROM guide_balances WHERE guide_id = ?').get(guideId) as any;
}

export function updateBalance(db: DB, guideId: number, patch: Record<string, number>): void {
  ensureBalance(db, guideId);
  const keys = Object.keys(patch);
  if (!keys.length) return;
  const setSql = keys.map((k) => `${k} = ${k} + ?`).join(', ');
  db.prepare(`UPDATE guide_balances SET ${setSql}, updated_at = ? WHERE guide_id = ?`).run(
    ...keys.map((k) => patch[k]),
    Date.now(),
    guideId
  );
}

export function logAudit(
  db: DB,
  operator: string,
  role: string,
  action: string,
  target: string,
  detail: unknown
) {
  db.prepare(
    'INSERT INTO audit_logs (operator, role, action, target, detail, created_at) VALUES (?,?,?,?,?,?)'
  ).run(operator, role, action, target, JSON.stringify(detail ?? ''), Date.now());
}
