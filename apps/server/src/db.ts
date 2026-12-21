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
  // 旧结构（导游分销/提现等历史版本）检测 → 业务表重置重建（系统未上线，无存量数据约束）
  dropLegacyBusinessTables(db);
  const schemaPath = path.join(import.meta.dirname, 'schema.sql');
  db.exec(fs.readFileSync(schemaPath, 'utf8'));
  migrate(db);
  return db;
}

/** 旧业务表全删（schema 重建新结构；档案类表 admin_users/guides/guide_accounts 保留） */
function dropLegacyBusinessTables(db: DB): void {
  const hasTable = (t: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);
  const hasColumn = (t: string, c: string) =>
    (db.prepare(`PRAGMA table_info(${t})`).all() as any[]).some((x) => x.name === c);
  const legacy =
    (hasTable('bindings') && !hasColumn('bindings', 'inviter_user_id')) ||
    (hasTable('commissions') && !hasColumn('commissions', 'commission_no')) ||
    hasTable('withdrawals');
  if (!legacy) return;
  for (const t of [
    'bindings', 'binding_attempts', 'scan_events', 'registration_events', 'rule_versions',
    'order_snapshots', 'commissions', 'commission_events', 'guide_balances', 'user_balances',
    'after_sales', 'withdrawals', 'withdrawal_transfers', 'feedbacks', 'users',
  ]) {
    db.exec(`DROP TABLE IF EXISTS ${t}`);
  }
  console.log('[migrate] 检测到旧业务结构，已重置为全员二级分销结构（重跑 pnpm seed 重建演示数据）');
}

/** 轻量迁移：schema.sql 只对新建库生效，已有库在此补列 */
function migrate(db: DB): void {
  const hasTable = (t: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);
  const hasColumn = (table: string, column: string) => {
    if (!hasTable(table)) return true;
    return (db.prepare(`PRAGMA table_info(${table})`).all() as any[]).some((c) => c.name === column);
  };
  // users 表补分佣相关列（旧库升级）
  if (hasTable('users')) {
    if (!hasColumn('users', 'material_code')) {
      db.exec('ALTER TABLE users ADD COLUMN material_code TEXT UNIQUE');
    }
    if (!hasColumn('users', 'distributor_tier')) {
      db.exec('ALTER TABLE users ADD COLUMN distributor_tier TEXT');
    }
    if (!hasColumn('users', 'role_name')) {
      db.exec('ALTER TABLE users ADD COLUMN role_name TEXT');
    }
  }
  // commissions 表补 beneficiary_role
  if (hasTable('commissions') && !hasColumn('commissions', 'beneficiary_role')) {
    db.exec('ALTER TABLE commissions ADD COLUMN beneficiary_role TEXT');
  }
}

export function tx<T>(db: DB, fn: () => T): T {
  return db.transaction(fn)();
}

/** 余额行不存在时补零行（幂等；受益人维度） */
export function ensureBalance(db: DB, userId: string): void {
  db.prepare(
    'INSERT OR IGNORE INTO user_balances (user_id, updated_at) VALUES (?, ?)'
  ).run(userId, Date.now());
}

export function getBalance(db: DB, userId: string) {
  ensureBalance(db, userId);
  return db.prepare('SELECT * FROM user_balances WHERE user_id = ?').get(userId) as any;
}

export function updateBalance(db: DB, userId: string, patch: Record<string, number>): void {
  ensureBalance(db, userId);
  const keys = Object.keys(patch);
  if (!keys.length) return;
  const setSql = keys.map((k) => `${k} = ${k} + ?`).join(', ');
  db.prepare(`UPDATE user_balances SET ${setSql}, updated_at = ? WHERE user_id = ?`).run(
    ...keys.map((k) => patch[k]),
    Date.now(),
    userId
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
