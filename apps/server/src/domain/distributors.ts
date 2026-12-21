// 分佣角色域：角色 CRUD、按角色取比例、申请/审批
import type { DB } from '../db.js';
import { nowTs } from '../config.js';

export interface DistributorRole {
  role_name: string;
  tier: 'l1' | 'l2';
  level1_bps: number;
  level2_bps: number;
  scope: string;
  description: string;
  status: string;
  created_at: number;
  updated_at: number;
}

// ---------- 角色 CRUD ----------

export function listRoles(db: DB): DistributorRole[] {
  return db.prepare('SELECT * FROM distributor_roles ORDER BY tier, role_name').all() as DistributorRole[];
}

export function getRole(db: DB, roleName: string): DistributorRole | null {
  return (db.prepare('SELECT * FROM distributor_roles WHERE role_name = ?').get(roleName) as DistributorRole) ?? null;
}

export function createRole(db: DB, input: {
  roleName: string; tier: 'l1' | 'l2'; level1Bps?: number; level2Bps?: number;
  scope?: string[]; description?: string;
}): DistributorRole {
  if (getRole(db, input.roleName)) throw new Error(`角色「${input.roleName}」已存在`);
  const scope = JSON.stringify(input.scope ?? ['base', 'membership']);
  db.prepare(
    `INSERT INTO distributor_roles (role_name, tier, level1_bps, level2_bps, scope, description, status, created_at, updated_at)
     VALUES (?,?,?,?,?,?, 'active', ?, ?)`
  ).run(input.roleName, input.tier, input.level1Bps ?? 0, input.level2Bps ?? 0, scope, input.description ?? '', nowTs(), nowTs());
  return getRole(db, input.roleName)!;
}

export function updateRole(db: DB, roleName: string, patch: {
  level1Bps?: number; level2Bps?: number; scope?: string[]; description?: string; status?: string;
}): void {
  const fields: string[] = [];
  const params: unknown[] = [];
  if (patch.level1Bps !== undefined) { fields.push('level1_bps = ?'); params.push(patch.level1Bps); }
  if (patch.level2Bps !== undefined) { fields.push('level2_bps = ?'); params.push(patch.level2Bps); }
  if (patch.scope !== undefined) { fields.push('scope = ?'); params.push(JSON.stringify(patch.scope)); }
  if (patch.description !== undefined) { fields.push('description = ?'); params.push(patch.description); }
  if (patch.status !== undefined) { fields.push('status = ?'); params.push(patch.status); }
  if (fields.length) {
    fields.push('updated_at = ?');
    params.push(nowTs(), roleName);
    db.prepare(`UPDATE distributor_roles SET ${fields.join(', ')} WHERE role_name = ?`).run(...params);
  }
}

export function deleteRole(db: DB, roleName: string): void {
  const used = db.prepare('SELECT COUNT(*) AS n FROM users WHERE role_name = ?').get(roleName) as any;
  if (used.n > 0) throw new Error(`角色「${roleName}」已被 ${used.n} 个用户使用，不可删除（可停用）`);
  db.prepare('DELETE FROM distributor_roles WHERE role_name = ?').run(roleName);
}

/** 按角色取 L1/L2 比例（含 scope 匹配；角色不存在或停用 → null） */
export function getRatesForRole(db: DB, roleName: string | null, orderType?: string): {
  level1Bps: number; level2Bps: number; roleName: string; tier: string;
} | null {
  // 无角色 → 默认（无分佣资格）
  if (!roleName) return null;
  const role = getRole(db, roleName);
  if (!role || role.status !== 'active') return null;
  if (orderType) {
    const scope = JSON.parse(role.scope || '[]') as string[];
    if (!scope.includes(orderType)) return null;
  }
  return {
    level1Bps: role.level1_bps,
    level2Bps: role.level2_bps,
    roleName: role.role_name,
    tier: role.tier,
  };
}

/** 管理员给分佣用户分配/变更计佣角色（新订单起按新角色比例计佣，历史佣金不变） */
export function assignUserRole(db: DB, userId: string, roleName: string): any {
  const user = db.prepare('SELECT * FROM users WHERE user_id = ?').get(userId) as any;
  if (!user) throw new Error('用户不存在');
  if (!user.distributor_tier) throw new Error('该用户是普通用户，无计佣角色；需先通过申请成为分佣用户');
  const role = getRole(db, roleName);
  if (!role) throw new Error(`角色「${roleName}」不存在`);
  if (role.status !== 'active') throw new Error(`角色「${roleName}」已停用，不可分配`);
  if (role.tier !== user.distributor_tier) {
    throw new Error(
      `角色层级（${role.tier === 'l1' ? '一级' : '二级'}）与用户身份（${user.distributor_tier === 'l1' ? '一级' : '二级'}）不一致`
    );
  }
  db.prepare('UPDATE users SET role_name = ? WHERE user_id = ?').run(roleName, userId);
  return db.prepare('SELECT * FROM users WHERE user_id = ?').get(userId);
}

// ---------- 申请 / 审批 ----------

export function createApplication(db: DB, input: {
  userId: string; type: 'new' | 'upgrade'; reason?: string;
}): any {
  const user = db.prepare('SELECT * FROM users WHERE user_id = ?').get(input.userId) as any;
  if (!user) throw new Error('用户不存在');
  if (user.distributor_tier === 'l1') throw new Error('已是一级分佣用户，无需申请');

  // 已有待审申请 → 不重复
  const existing = db
    .prepare("SELECT * FROM distributor_applications WHERE user_id = ? AND status = 'pending'")
    .get(input.userId) as any;
  if (existing) throw new Error('已有待审核的申请');

  // 升级申请：记录当前订单数
  let orderCount: number | null = null;
  if (input.type === 'upgrade') {
    if (user.distributor_tier !== 'l2') throw new Error('仅二级分佣用户可申请升级');
    orderCount = (
      db
        .prepare("SELECT COUNT(*) AS n FROM commissions WHERE beneficiary_user_id = ? AND status != 'revoked'")
        .get(input.userId) as any
    ).n;
  }

  const info = db.prepare(
    `INSERT INTO distributor_applications (user_id, type, current_tier, applied_tier, status, reason, order_count, created_at)
     VALUES (?,?,?,?, 'pending', ?, ?, ?)`
  ).run(input.userId, input.type, user.distributor_tier, 'l1', input.reason ?? '', orderCount, nowTs());
  return db.prepare('SELECT * FROM distributor_applications WHERE id = ?').get(Number(info.lastInsertRowid));
}

export function reviewApplication(db: DB, id: number, approve: boolean, note: string, reviewer: string): any {
  const app = db.prepare('SELECT * FROM distributor_applications WHERE id = ?').get(id) as any;
  if (!app) throw new Error('申请不存在');
  if (app.status !== 'pending') throw new Error('该申请已处理');

  db.prepare(
    "UPDATE distributor_applications SET status = ?, reviewed_by = ?, reviewed_at = ?, review_note = ? WHERE id = ?"
  ).run(approve ? 'approved' : 'rejected', reviewer, nowTs(), note, id);

  if (approve) {
    // 升级为一级
    db.prepare("UPDATE users SET distributor_tier = 'l1', role_name = COALESCE(role_name, 'l1_default') WHERE user_id = ?")
      .run(app.user_id);
  }
  return db.prepare('SELECT * FROM distributor_applications WHERE id = ?').get(id);
}

export function listApplications(db: DB, status?: string): any[] {
  const cond = status ? "WHERE a.status = ?" : '';
  const params = status ? [status] : [];
  return db
    .prepare(
      `SELECT a.*, u.name, u.openid, u.distributor_tier, u.role_name
       FROM distributor_applications a LEFT JOIN users u ON u.user_id = a.user_id
       ${cond} ORDER BY a.created_at DESC LIMIT 200`
    )
    .all(...params);
}

/** 检查二级用户是否达到升级条件（用于自动触发） */
export function checkUpgradeEligibility(db: DB, userId: string, threshold: number): { eligible: boolean; orderCount: number } {
  const user = db.prepare('SELECT * FROM users WHERE user_id = ?').get(userId) as any;
  if (!user || user.distributor_tier !== 'l2') return { eligible: false, orderCount: 0 };
  const orderCount = (
    db
      .prepare("SELECT COUNT(*) AS n FROM commissions WHERE beneficiary_user_id = ? AND status != 'revoked'")
      .get(userId) as any
  ).n;
  return { eligible: orderCount >= threshold, orderCount };
}
