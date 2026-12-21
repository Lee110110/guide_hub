// 分佣角色/规则域：角色（身份实体）绑定规则（费率实体）；申请/审批
import type { DB } from '../db.js';
import { nowTs } from '../config.js';

export interface DistributorRole {
  role_name: string;
  description: string;
  status: string;
  rule_id: number | null;
  created_at: number;
  updated_at: number;
}

export interface CommissionRule {
  id: number;
  title: string;
  level1_bps: number;
  level2_bps: number;
  scope: string;
  description: string;
  status: string;
  created_at: number;
  updated_at: number;
}

// ---------- 规则 CRUD ----------

export function listRules(db: DB): any[] {
  return db
    .prepare(
      `SELECT r.*, IFNULL(GROUP_CONCAT(dr.role_name), '') AS bound_roles
       FROM commission_rules r
       LEFT JOIN distributor_roles dr ON dr.rule_id = r.id
       GROUP BY r.id ORDER BY r.id DESC`
    )
    .all() as any[];
}

export function getRule(db: DB, id: number): CommissionRule | null {
  return (db.prepare('SELECT * FROM commission_rules WHERE id = ?').get(id) as CommissionRule) ?? null;
}

export function createRule(db: DB, input: {
  title: string; level1Bps: number; level2Bps: number;
  scope?: string[]; description?: string;
}): CommissionRule {
  if (!input.title) throw new Error('规则标题不能为空');
  if (db.prepare('SELECT 1 FROM commission_rules WHERE title = ?').get(input.title)) {
    throw new Error(`规则「${input.title}」已存在`);
  }
  const scope = JSON.stringify(input.scope ?? ['base', 'membership']);
  const info = db
    .prepare(
      `INSERT INTO commission_rules (title, level1_bps, level2_bps, scope, description, status, created_at, updated_at)
       VALUES (?,?,?,?,?, 'active', ?, ?)`
    )
    .run(input.title, input.level1Bps, input.level2Bps, scope, input.description ?? '', nowTs(), nowTs());
  return getRule(db, Number(info.lastInsertRowid))!;
}

export function updateRule(db: DB, id: number, patch: {
  title?: string; level1Bps?: number; level2Bps?: number; scope?: string[]; description?: string; status?: string;
}): void {
  const fields: string[] = [];
  const params: unknown[] = [];
  if (patch.title !== undefined) { fields.push('title = ?'); params.push(patch.title); }
  if (patch.level1Bps !== undefined) { fields.push('level1_bps = ?'); params.push(patch.level1Bps); }
  if (patch.level2Bps !== undefined) { fields.push('level2_bps = ?'); params.push(patch.level2Bps); }
  if (patch.scope !== undefined) { fields.push('scope = ?'); params.push(JSON.stringify(patch.scope)); }
  if (patch.description !== undefined) { fields.push('description = ?'); params.push(patch.description); }
  if (patch.status !== undefined) { fields.push('status = ?'); params.push(patch.status); }
  if (fields.length) {
    fields.push('updated_at = ?');
    params.push(nowTs(), id);
    db.prepare(`UPDATE commission_rules SET ${fields.join(', ')} WHERE id = ?`).run(...params);
  }
}

export function deleteRule(db: DB, id: number): void {
  const used = db.prepare('SELECT COUNT(*) AS n FROM distributor_roles WHERE rule_id = ?').get(id) as any;
  if (used.n > 0) throw new Error(`该规则已被 ${used.n} 个角色绑定，不可删除（可停用或先解绑角色）`);
  db.prepare('DELETE FROM commission_rules WHERE id = ?').run(id);
}

/** 把规则绑定到一组角色（覆盖这些角色原有的绑定） */
export function bindRule(db: DB, ruleId: number, roleNames: string[]): { bound: number } {
  const rule = getRule(db, ruleId);
  if (!rule) throw new Error('规则不存在');
  let bound = 0;
  for (const name of roleNames) {
    const role = getRole(db, name);
    if (!role) throw new Error(`角色「${name}」不存在`);
    db.prepare('UPDATE distributor_roles SET rule_id = ?, updated_at = ? WHERE role_name = ?').run(ruleId, nowTs(), name);
    bound++;
  }
  return { bound };
}

// ---------- 角色 CRUD ----------

export function listRoles(db: DB): any[] {
  return db
    .prepare(
      `SELECT dr.*, cr.title AS rule_title, cr.level1_bps, cr.level2_bps, cr.scope, cr.status AS rule_status
       FROM distributor_roles dr LEFT JOIN commission_rules cr ON cr.id = dr.rule_id
       ORDER BY dr.role_name`
    )
    .all() as any[];
}

export function getRole(db: DB, roleName: string): DistributorRole | null {
  return (db.prepare('SELECT * FROM distributor_roles WHERE role_name = ?').get(roleName) as DistributorRole) ?? null;
}

/** 角色及其绑定的规则（工作台展示用） */
export function getRoleWithRule(db: DB, roleName: string | null): { role: DistributorRole | null; rule: CommissionRule | null } {
  if (!roleName) return { role: null, rule: null };
  const role = getRole(db, roleName);
  if (!role) return { role: null, rule: null };
  const rule = role.rule_id ? getRule(db, role.rule_id) : null;
  return { role, rule };
}

export function createRole(db: DB, input: {
  roleName: string; description?: string; ruleId?: number;
}): DistributorRole {
  if (getRole(db, input.roleName)) throw new Error(`角色「${input.roleName}」已存在`);
  if (input.ruleId && !getRule(db, input.ruleId)) throw new Error('要绑定的规则不存在');
  db.prepare(
    `INSERT INTO distributor_roles (role_name, description, rule_id, status, created_at, updated_at)
     VALUES (?,?,?, 'active', ?, ?)`
  ).run(input.roleName, input.description ?? '', input.ruleId ?? null, nowTs(), nowTs());
  return getRole(db, input.roleName)!;
}

export function updateRole(db: DB, roleName: string, patch: {
  description?: string; ruleId?: number | null; status?: string;
}): void {
  const fields: string[] = [];
  const params: unknown[] = [];
  if (patch.description !== undefined) { fields.push('description = ?'); params.push(patch.description); }
  if (patch.ruleId !== undefined) {
    if (patch.ruleId !== null && !getRule(db, patch.ruleId)) throw new Error('要绑定的规则不存在');
    fields.push('rule_id = ?'); params.push(patch.ruleId);
  }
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

/** 按角色取 L1/L2 比例：角色 → 绑定的规则（角色或规则停用/未绑定/范围不匹配 → null） */
export function getRatesForRole(db: DB, roleName: string | null, orderType?: string): {
  level1Bps: number; level2Bps: number; roleName: string; ruleTitle: string;
} | null {
  if (!roleName) return null;
  const role = getRole(db, roleName);
  if (!role || role.status !== 'active' || !role.rule_id) return null;
  const rule = getRule(db, role.rule_id);
  if (!rule || rule.status !== 'active') return null;
  if (orderType) {
    const scope = JSON.parse(rule.scope || '[]') as string[];
    if (!scope.includes(orderType)) return null;
  }
  return {
    level1Bps: rule.level1_bps,
    level2Bps: rule.level2_bps,
    roleName: role.role_name,
    ruleTitle: rule.title,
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
