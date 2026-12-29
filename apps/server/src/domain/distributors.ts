// 分佣角色/规则域：角色（身份实体）绑定规则（费率实体）；申请/审批
import type { DB } from '../db.js';
import { nowTs, randCode } from '../config.js';
import { createAccount, getAccountByUsername } from './accounts.js';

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

/** 管理员调整分佣身份（l1 ↔ l2）：二级→一级立即获得一级能力（邀请码可发展二级下线）；
 *  默认角色随层级切换（l1_default / l2_default），自定义角色保留；已产生的佣金不变 */
export function assignUserTier(db: DB, userId: string, tier: 'l1' | 'l2'): any {
  const user = db.prepare('SELECT * FROM users WHERE user_id = ?').get(userId) as any;
  if (!user) throw new Error('用户不存在');
  if (!user.distributor_tier) throw new Error('该用户是普通用户——需通过申请审批成为分佣用户后再调整身份');
  if (user.distributor_tier === tier) throw new Error('身份未变化');
  if (user.distributor_tier === 'l1' && tier === 'l2') {
    throw new Error('一级分佣用户不可调整为二级（仅支持二级调整为一级）');
  }
  const fromDefault = user.distributor_tier === 'l1' ? 'l1_default' : 'l2_default';
  const toDefault = tier === 'l1' ? 'l1_default' : 'l2_default';
  let roleName = user.role_name;
  if ((!roleName || roleName === fromDefault) && getRole(db, toDefault)) {
    roleName = toDefault;
  }
  db.prepare('UPDATE users SET distributor_tier = ?, role_name = ? WHERE user_id = ?').run(tier, roleName, userId);
  return db.prepare('SELECT * FROM users WHERE user_id = ?').get(userId);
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

/** 注册申请（地推员 H5 公开提交）：用户名 + 手机号（短信验证码校验在路由层）+ 兑换码/邀请码（选填）
 *  码类型自动识别：
 *  - 命中 material_cards = 兑换码（预印物料卡）→ 审批后成为二级并关联物料卡
 *  - 命中一级用户的邀请码（users.invite_code）→ 审批后成为二级并挂到邀请码主人名下
 *  - 不填码 → 申请成为一级分佣用户（code_type=none，applied_tier=l1） */
export function createDriverApplication(db: DB, input: {
  name: string; phone: string; materialCode: string; promoter?: string;
}): any {
  const name = String(input.name ?? '').trim();
  const phone = String(input.phone ?? '').trim();
  const code = String(input.materialCode ?? '').trim();
  if (name.length < 2) throw new Error('请填写用户名（至少 2 个字）');
  if (!/^1\d{10}$/.test(phone)) throw new Error('请填写正确的 11 位手机号');
  let codeType: 'material' | 'invite' | 'none' = 'none';
  if (code) {
    codeType = 'material';
    const card = db.prepare('SELECT * FROM material_cards WHERE code = ?').get(code) as any;
    if (card) {
      if (card.status === 'claimed') throw new Error('该兑换码已被关联');
      if (card.status === 'disabled') throw new Error('该兑换码已作废');
    } else {
      const inviter = db.prepare('SELECT * FROM users WHERE invite_code = ?').get(code) as any;
      if (!inviter) throw new Error('兑换码/邀请码不存在，请核对后重新输入');
      if (inviter.distributor_tier !== 'l1') throw new Error('该邀请码不是一级分佣用户的邀请码，无法用于注册');
      codeType = 'invite';
    }
  }
  // 防重复提交：同手机号已有待审核申请；有码时同码也防重复（空码不参与比较，否则 ''='' 误伤）
  const pend = code
    ? (db
        .prepare("SELECT * FROM distributor_applications WHERE type = 'driver' AND status = 'pending' AND (applicant_phone = ? OR material_code = ?)")
        .get(phone, code) as any)
    : (db
        .prepare("SELECT * FROM distributor_applications WHERE type = 'driver' AND status = 'pending' AND applicant_phone = ?")
        .get(phone) as any);
  if (pend) throw new Error(pend.applicant_phone === phone ? '该手机号已有待审核的申请，请耐心等待' : '该兑换码/邀请码已有待审核的申请');

  const appliedTier = codeType === 'none' ? 'l1' : 'l2';
  const followToken = randCode(12);
  const info = db.prepare(
    `INSERT INTO distributor_applications (user_id, type, applied_tier, status, reason, applicant_name, applicant_phone, material_code, code_type, promoter, follow_token, created_at)
     VALUES ('', 'driver', ?, 'pending', '', ?, ?, ?, ?, ?, ?, ?)`
  ).run(appliedTier, name, phone, code, codeType, String(input.promoter ?? '').trim().slice(0, 64), followToken, nowTs());
  return db.prepare('SELECT * FROM distributor_applications WHERE id = ?').get(Number(info.lastInsertRowid));
}

/** 司机关注服务号后回写 openId（按 follow_token 定位申请；已审批则同步写入司机用户） */
export function bindDriverOpenid(db: DB, followToken: string, openid: string): { bound: boolean; applicationId?: number } {
  if (!followToken || !openid) return { bound: false };
  const app = db.prepare("SELECT * FROM distributor_applications WHERE follow_token = ? AND type = 'driver'").get(followToken) as any;
  if (!app) return { bound: false };
  db.prepare('UPDATE distributor_applications SET openid = ? WHERE id = ?').run(openid, app.id);
  if (app.user_id) {
    // 已审批：同步到司机用户（已有 openid 不覆盖，避免覆盖小程序端上报的 openid）
    db.prepare("UPDATE users SET openid = ? WHERE user_id = ? AND (openid IS NULL OR openid = '')").run(openid, app.user_id);
  }
  return { bound: true, applicationId: app.id };
}

export function reviewApplication(db: DB, id: number, approve: boolean, note: string, reviewer: string): any {
  const app = db.prepare('SELECT * FROM distributor_applications WHERE id = ?').get(id) as any;
  if (!app) throw new Error('申请不存在');
  if (app.status !== 'pending') throw new Error('该申请已处理');

  const now = nowTs();
  const run = db.transaction(() => {
    let driverAccount: { username: string; initialPassword: string } | null = null;
    let createdUserId: string | null = null;

    if (approve && app.type === 'driver') {
      // ---- 注册申请审批通过：建分佣用户 + 工作台账号
      // code_type=material：预印物料卡兑换码 → 二级，关联物料码（卡码成为其物料码）
      // code_type=invite：一级分佣者的邀请码 → 二级，成为其二级下线（永久分销关系），物料码自动生成
      // code_type=none：未填码 → 一级分佣用户（默认角色 l1_default），物料码自动生成
      const codeType: 'material' | 'invite' | 'none' =
        app.code_type === 'invite' ? 'invite' : app.code_type === 'none' ? 'none' : 'material';
      let card: any = null;
      let inviterUserId: string | null = null;
      if (codeType === 'material') {
        card = db.prepare('SELECT * FROM material_cards WHERE code = ?').get(app.material_code) as any;
        if (!card) throw new Error('物料卡不存在');
        if (card.status === 'claimed') throw new Error('该物料卡已被其他用户关联');
        if (card.status === 'disabled') throw new Error('该物料卡已作废');
      } else if (codeType === 'invite') {
        const inviter = db.prepare('SELECT * FROM users WHERE invite_code = ?').get(app.material_code) as any;
        if (!inviter) throw new Error('邀请码不存在');
        if (inviter.distributor_tier !== 'l1') throw new Error('该邀请码已不是一级分佣用户，无法建立分销关系');
        inviterUserId = inviter.user_id;
      }
      const tier = codeType === 'none' ? 'l1' : 'l2';
      const roleName = codeType === 'none' ? 'l1_default' : 'l2_default';

      const phone = app.applicant_phone as string;
      if (db.prepare('SELECT 1 FROM users WHERE phone = ?').get(phone)) {
        throw new Error('该手机号已存在分佣用户，请勿重复创建');
      }
      // 本地用户编号：c- 前缀，避免与听着游用户编号冲突
      let userId = '';
      for (;;) {
        const c = `c-${randCode(6)}`;
        if (!db.prepare('SELECT 1 FROM users WHERE user_id = ?').get(c)) { userId = c; break; }
      }
      let inviteCode = '';
      for (;;) {
        const code = randCode(8);
        if (!db.prepare('SELECT 1 FROM users WHERE invite_code = ?').get(code)) { inviteCode = code; break; }
      }
      // 用户自己的物料码：兑换码注册 = 卡码；邀请码注册 = 自动生成（与卡池/用户码联合查重）
      let ownMaterialCode = card?.code ?? '';
      if (!ownMaterialCode) {
        for (;;) {
          const code = randCode(8);
          if (db.prepare('SELECT 1 FROM users WHERE material_code = ?').get(code)) continue;
          if (db.prepare('SELECT 1 FROM material_cards WHERE code = ?').get(code)) continue;
          ownMaterialCode = code;
          break;
        }
      }
      db.prepare(
        `INSERT INTO users (user_id, name, phone, openid, invite_code, material_code, distributor_tier, role_name, cooperation_status, registered_at, created_at)
         VALUES (?,?,?,?,?,?,?,?, 'active', ?, ?)`
      ).run(userId, app.applicant_name || phone, phone, app.openid || null, inviteCode, ownMaterialCode, tier, roleName, now, now);
      db.prepare('INSERT OR IGNORE INTO user_balances (user_id, updated_at) VALUES (?, ?)').run(userId, now);

      if (codeType === 'material') {
        db.prepare("UPDATE material_cards SET status = 'claimed', owner_user_id = ?, claimed_at = ? WHERE id = ?")
          .run(userId, now, card.id);
        // promoter 是某个一级分佣用户的 userId 时，自动建立分销关系（司机挂在其名下拿 L2 位佣金）
        if (app.promoter) {
          const up = db.prepare('SELECT * FROM users WHERE user_id = ?').get(app.promoter) as any;
          if (up && up.distributor_tier === 'l1') {
            db.prepare(
              `INSERT INTO bindings (user_id, inviter_user_id, binding_type, source_type, source_ref, first_source_at, bound_at, created_at)
               VALUES (?,?, 'distributor', 'manual', ?, ?, ?, ?)`
            ).run(userId, up.user_id, `地推领卡（${app.promoter}）`, now, now, now);
          }
        }
      } else if (inviterUserId) {
        // 邀请码注册：直接建立分销关系（新用户 → 邀请码主人）
        db.prepare(
          `INSERT INTO bindings (user_id, inviter_user_id, binding_type, source_type, source_ref, first_source_at, bound_at, created_at)
           VALUES (?,?, 'distributor', 'apply', ?, ?, ?, ?)`
        ).run(userId, inviterUserId, `邀请码注册（${app.material_code}）`, now, now, now);
      }

      // 工作台账号：登录名默认手机号（被占用则回退 userId）
      const username = getAccountByUsername(db, phone) ? userId : phone;
      const acc = createAccount(db, { userId, username });
      driverAccount = { username: acc.account.username, initialPassword: acc.initialPassword };
      createdUserId = userId;

      db.prepare(
        "UPDATE distributor_applications SET status = 'approved', reviewed_by = ?, reviewed_at = ?, review_note = ?, user_id = ? WHERE id = ?"
      ).run(reviewer, now, note, userId, id);
    } else {
      db.prepare(
        "UPDATE distributor_applications SET status = ?, reviewed_by = ?, reviewed_at = ?, review_note = ? WHERE id = ?"
      ).run(approve ? 'approved' : 'rejected', reviewer, now, note, id);
      if (approve) {
        // 升级为一级（new/upgrade 申请）
        db.prepare("UPDATE users SET distributor_tier = 'l1', role_name = COALESCE(role_name, 'l1_default') WHERE user_id = ?")
          .run(app.user_id);
      }
    }
    return { driverAccount, createdUserId };
  });
  const extra = run();
  return {
    ...(db.prepare('SELECT * FROM distributor_applications WHERE id = ?').get(id) as any),
    driverAccount: extra.driverAccount,
  };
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
