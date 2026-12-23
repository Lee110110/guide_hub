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

/** 旧业务表全删（schema 重建新结构；档案类表 admin_users 保留） */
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
  console.log('[migrate] 检测到旧业务结构，已重置为分佣用户结构（重跑 pnpm seed 重建演示数据）');
}

/** 轻量迁移：schema.sql 只对新建库生效，已有库在此补列/迁数据 */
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
    if (!hasColumn('users', 'cooperation_status')) {
      db.exec("ALTER TABLE users ADD COLUMN cooperation_status TEXT NOT NULL DEFAULT 'active'");
    }
    if (!hasColumn('users', 'phone')) {
      db.exec('ALTER TABLE users ADD COLUMN phone TEXT');
    }
  }
  // commissions 表补 beneficiary_role
  if (hasTable('commissions') && !hasColumn('commissions', 'beneficiary_role')) {
    db.exec('ALTER TABLE commissions ADD COLUMN beneficiary_role TEXT');
  }
  // ---- 角色/规则拆分迁移：旧 distributor_roles（含比例）→ commission_rules + 绑定 ----
  if (hasTable('distributor_roles') && hasColumn('distributor_roles', 'level1_bps') && !hasColumn('distributor_roles', 'rule_id')) {
    db.exec('ALTER TABLE distributor_roles ADD COLUMN rule_id INTEGER');
    const roles = db.prepare('SELECT * FROM distributor_roles').all() as any[];
    const now = Date.now();
    for (const r of roles) {
      const info = db
        .prepare(
          `INSERT INTO commission_rules (title, level1_bps, level2_bps, scope, description, status, created_at, updated_at)
           VALUES (?,?,?,?,?,?,?,?)`
        )
        .run(`${r.role_name}规则`, r.level1_bps ?? 0, r.level2_bps ?? 0, r.scope ?? '["base","membership"]', r.description ?? '', r.status ?? 'active', now, now);
      db.prepare('UPDATE distributor_roles SET rule_id = ? WHERE role_name = ?').run(Number(info.lastInsertRowid), r.role_name);
    }
    console.log('[migrate] 角色比例已拆分为规则并绑定（commission_rules）');
  }
  // 角色表补 rule_id（新建库由 schema 创建）
  if (hasTable('distributor_roles') && !hasColumn('distributor_roles', 'rule_id')) {
    db.exec('ALTER TABLE distributor_roles ADD COLUMN rule_id INTEGER');
  }
  // 申请表补司机领卡列（存量库升级）
  if (hasTable('distributor_applications')) {
    for (const col of ['applicant_name', 'applicant_phone', 'material_code', 'promoter', 'follow_token', 'openid', 'code_type']) {
      if (!hasColumn('distributor_applications', col)) {
        db.exec(`ALTER TABLE distributor_applications ADD COLUMN ${col} TEXT`);
      }
    }
  }
  // ---- 导游层合并迁移：guides/guide_accounts → workbench_accounts + users ----
  if (hasTable('guides')) {
    const now = Date.now();
    const rows = db
      .prepare(
        `SELECT ga.*, g.status AS guide_status, g.phone AS guide_phone
         FROM guide_accounts ga JOIN guides g ON g.id = ga.guide_id`
      )
      .all() as any[];
    const idMap = new Map<number, string | null>(); // guide_id → user_id（feedbacks 迁移用）
    for (const r of rows) {
      idMap.set(r.guide_id, r.platform_user_id ?? null);
      if (!r.platform_user_id) continue; // 未关联用户的旧账号不迁移
      if (hasTable('users') && !db.prepare('SELECT 1 FROM users WHERE user_id = ?').get(r.platform_user_id)) continue;
      db.prepare(
        `INSERT OR IGNORE INTO workbench_accounts (user_id, username, password_hash, must_change_password, status, last_login_at, created_at)
         VALUES (?,?,?,?,?,?,?)`
      ).run(r.platform_user_id, r.username, r.password_hash, r.must_change_password, r.status, r.last_login_at, r.created_at ?? now);
      // 合作状态搬到用户上
      db.prepare('UPDATE users SET cooperation_status = ? WHERE user_id = ?').run(r.guide_status ?? 'active', r.platform_user_id);
      if (r.guide_phone) {
        db.prepare('UPDATE users SET phone = COALESCE(phone, ?) WHERE user_id = ?').run(r.guide_phone, r.platform_user_id);
      }
    }
    // feedbacks.guide_id → user_id（先补列，再迁值，旧列保留为可空遗留列）
    if (hasTable('feedbacks') && hasColumn('feedbacks', 'guide_id') && !hasColumn('feedbacks', 'user_id')) {
      db.exec('ALTER TABLE feedbacks ADD COLUMN user_id TEXT');
      const fb = db.prepare('SELECT id, guide_id FROM feedbacks WHERE guide_id IS NOT NULL').all() as any[];
      for (const f of fb) {
        const uid = idMap.get(f.guide_id) ?? null;
        if (uid) db.prepare('UPDATE feedbacks SET user_id = ? WHERE id = ?').run(uid, f.id);
      }
    }
    // 状态历史迁移（可留）
    for (const t of ['guides', 'guide_accounts', 'guide_cards', 'guide_status_history']) {
      db.exec(`DROP TABLE IF EXISTS ${t}`);
    }
    console.log('[migrate] 导游层已合并到分佣用户（workbench_accounts + users.cooperation_status）');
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
