// 绑定域：两种绑定（distributor 分销关系 / buyer 购买归属）+ 自动过期。
// 分销关系（L2→L1）：永久，管理员可手动解除。
// 购买归属（buyer→分佣用户）：锁客期内有效，到期自动删除，可重新归属。
import type { DB } from '../db.js';
import { nowTs, randCode } from '../config.js';
import { getLockInDays } from './settings.js';

export interface BindingRow {
  id: number;
  user_id: string;
  inviter_user_id: string;
  binding_type: 'distributor' | 'buyer';
  visitor_id: string | null;
  source_type: string;
  source_ref: string;
  first_source_at: number;
  bound_at: number;
  expires_at: number | null;
  created_at: number;
}

// ---------- 用户 ----------

function uniqueCode(db: DB, column: string): string {
  for (;;) {
    const code = randCode(8);
    if (!db.prepare(`SELECT 1 FROM users WHERE ${column} = ?`).get(code)) return code;
  }
}

export function ensureUser(
  db: DB,
  input: { userId: string; openid?: string; name?: string; phone?: string; ts?: number }
): void {
  const existing = db.prepare('SELECT * FROM users WHERE user_id = ?').get(input.userId) as any;
  if (!existing) {
    db.prepare(
      `INSERT INTO users (user_id, openid, name, phone, invite_code, material_code, registered_at, created_at)
       VALUES (?,?,?,?,?,?,?,?)`
    ).run(
      input.userId,
      input.openid ?? null,
      input.name ?? null,
      input.phone ?? null,
      uniqueCode(db, 'invite_code'),
      uniqueCode(db, 'material_code'),
      input.ts ?? nowTs(),
      nowTs()
    );
    return;
  }
  const patch: string[] = [];
  const params: unknown[] = [];
  if (input.openid && !existing.openid) { patch.push('openid = ?'); params.push(input.openid); }
  if (input.name && !existing.name) { patch.push('name = ?'); params.push(input.name); }
  if (input.phone && !existing.phone) { patch.push('phone = ?'); params.push(input.phone); }
  if (patch.length) {
    db.prepare(`UPDATE users SET ${patch.join(', ')} WHERE user_id = ?`).run(...params, input.userId);
  }
}

export function getUser(db: DB, userId: string): any {
  return db.prepare('SELECT * FROM users WHERE user_id = ?').get(userId) ?? null;
}

export function getUserByMaterialCode(db: DB, code: string): any {
  return db.prepare('SELECT * FROM users WHERE material_code = ?').get(code) ?? null;
}

export function getUserByInviteCode(db: DB, code: string): any {
  return db.prepare('SELECT * FROM users WHERE invite_code = ?').get(code) ?? null;
}

// ---------- 扫码 ----------

export function recordScan(
  db: DB,
  input: { code: string; visitorId: string; codeType?: 'material' | 'invite'; ts?: number }
): { ownerUserId: string | null; codeType: 'material' | 'invite' } {
  const codeType = input.codeType ?? 'material';
  const owner = codeType === 'invite'
    ? getUserByInviteCode(db, input.code)
    : getUserByMaterialCode(db, input.code);
  if (!owner) return { ownerUserId: null, codeType };
  db.prepare('INSERT INTO scan_events (user_id, visitor_id, code, code_type, ts) VALUES (?,?,?,?,?)').run(
    owner.user_id, input.visitorId, input.code, codeType, input.ts ?? nowTs()
  );
  return { ownerUserId: owner.user_id, codeType };
}

// ---------- 购买归属绑定（buyer） ----------

/**
 * 扫物料码 → 建立购买归属（锁客期内有效）。
 * 规则：
 * - 同一用户同一时间只能有一条 buyer 绑定
 * - 已有绑定且未过期 → 保留首次归属（不覆盖）
 * - 已有绑定但已过期 → 删除旧绑定，建立新绑定
 * - 物料码主人必须是分佣用户（l1 或 l2），否则拒绝
 */
export function bindBuyer(
  db: DB,
  input: { userId: string; materialCode: string; visitorId?: string }
): { created: boolean; binding: BindingRow | null; reason?: string } {
  ensureUser(db, { userId: input.userId });
  const owner = getUserByMaterialCode(db, input.materialCode);
  if (!owner) return { created: false, binding: null, reason: '无效的物料码' };
  if (!owner.distributor_tier) return { created: false, binding: null, reason: '物料码主人不是分佣用户' };
  // 不能绑定自己：同一 userId，或手机号相同（司机小程序身份与本地分佣用户编号不同，按手机号识别）
  const buyer = getUser(db, input.userId);
  if (owner.user_id === input.userId || (buyer?.phone && owner.phone && buyer.phone === owner.phone)) {
    db.prepare("INSERT INTO binding_attempts (user_id, inviter_user_id, binding_type, result, detail, created_at) VALUES (?,?,?,?,?,?)")
      .run(input.userId, owner.user_id, 'buyer', 'rejected', '不能绑定自己的物料码（自购不绑定）', nowTs());
    return { created: false, binding: null, reason: '不能绑定自己的物料码' };
  }

  // 清理过期绑定
  const expired = db
    .prepare("DELETE FROM bindings WHERE user_id = ? AND binding_type = 'buyer' AND expires_at IS NOT NULL AND expires_at < ?")
    .run(input.userId, nowTs());
  if (expired.changes > 0) {
    db.prepare("INSERT INTO binding_attempts (user_id, inviter_user_id, binding_type, result, detail, created_at) VALUES (?,?,?,?,?,?)")
      .run(input.userId, '', 'buyer', 'expired_rebind', '旧绑定过期已删除', nowTs());
  }

  // 检查现有绑定
  const existing = db
    .prepare("SELECT * FROM bindings WHERE user_id = ? AND binding_type = 'buyer'")
    .get(input.userId) as BindingRow | undefined;
  if (existing) {
    db.prepare("INSERT INTO binding_attempts (user_id, inviter_user_id, binding_type, result, detail, created_at) VALUES (?,?,?,?,?,?)")
      .run(input.userId, existing.inviter_user_id, 'buyer', 'kept_existing', '已有购买归属，不覆盖', nowTs());
    return { created: false, binding: existing };
  }

  // 建立新绑定
  const lockInDays = getLockInDays(db);
  const expiresAt = lockInDays != null ? nowTs() + lockInDays * 86_400_000 : null;
  db.prepare(
    `INSERT INTO bindings (user_id, inviter_user_id, binding_type, visitor_id, source_type, source_ref, first_source_at, bound_at, expires_at, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)`
  ).run(
    input.userId, owner.user_id, 'buyer', input.visitorId ?? null, 'scan',
    `扫物料码 ${input.materialCode}`, nowTs(), nowTs(), expiresAt, nowTs()
  );
  const binding = db
    .prepare("SELECT * FROM bindings WHERE user_id = ? AND binding_type = 'buyer'")
    .get(input.userId) as BindingRow;
  db.prepare("INSERT INTO binding_attempts (user_id, inviter_user_id, binding_type, result, detail, created_at) VALUES (?,?,?,?,?,?)")
    .run(input.userId, owner.user_id, 'buyer', 'created', `扫物料码 ${input.materialCode}，锁客期至 ${expiresAt ? new Date(expiresAt).toISOString() : '永久'}`, nowTs());
  return { created: true, binding };
}

// ---------- 分销关系绑定（distributor: L2→L1） ----------

/**
 * 扫邀请码 → 建立分销关系（L2→L1，永久）。
 * 规则：
 * - 邀请码主人必须是一级用户（distributor_tier='l1'）
 * - 扫码者不能已是一级（一级不能被邀请）
 * - 扫码者不能已有分销关系（不覆盖）
 */
export function bindDistributor(
  db: DB,
  input: { userId: string; inviteCode: string }
): { created: boolean; reason?: string } {
  ensureUser(db, { userId: input.userId });
  const owner = getUserByInviteCode(db, input.inviteCode);
  if (!owner) return { created: false, reason: '无效的邀请码' };
  if (owner.distributor_tier !== 'l1') return { created: false, reason: '邀请码主人不是一级分佣用户' };
  if (owner.user_id === input.userId) return { created: false, reason: '不能邀请自己' };

  // 已有分销关系 → 不覆盖
  const existing = db
    .prepare("SELECT * FROM bindings WHERE user_id = ? AND binding_type = 'distributor'")
    .get(input.userId) as BindingRow | undefined;
  if (existing) {
    db.prepare("INSERT INTO binding_attempts (user_id, inviter_user_id, binding_type, result, detail, created_at) VALUES (?,?,?,?,?,?)")
      .run(input.userId, existing.inviter_user_id, 'distributor', 'kept_existing', '已有分销关系，不覆盖', nowTs());
    return { created: false, reason: '已有分销关系' };
  }

  // 建立分销关系 + 升级用户身份为二级
  db.prepare(
    `INSERT INTO bindings (user_id, inviter_user_id, binding_type, source_type, source_ref, first_source_at, bound_at, created_at)
     VALUES (?,?,?,?,?,?,?,?)`
  ).run(
    input.userId, owner.user_id, 'distributor', 'scan',
    `扫邀请码 ${input.inviteCode}，成为二级分佣用户`, nowTs(), nowTs(), nowTs()
  );
  // 设置用户为二级 + 默认计佣角色（已有角色不覆盖）
  db.prepare(
    "UPDATE users SET distributor_tier = 'l2', role_name = COALESCE(role_name, 'l2_default') WHERE user_id = ? AND distributor_tier IS NULL"
  ).run(input.userId);
  db.prepare("INSERT INTO binding_attempts (user_id, inviter_user_id, binding_type, result, detail, created_at) VALUES (?,?,?,?,?,?)")
    .run(input.userId, owner.user_id, 'distributor', 'created', `扫邀请码 ${input.inviteCode}，成为二级分佣用户`, nowTs());
  return { created: true };
}

// ---------- 管理员解绑 ----------

/** 管理员解除 L2→L1 分销关系（仅限 distributor 类型；buyer 类型不可手动解除） */
export function unbindDistributor(db: DB, userId: string, operator: string): { success: boolean; message: string } {
  const binding = db
    .prepare("SELECT * FROM bindings WHERE user_id = ? AND binding_type = 'distributor'")
    .get(userId) as BindingRow | undefined;
  if (!binding) return { success: false, message: '该用户无分销关系' };
  db.prepare("DELETE FROM bindings WHERE id = ?").run(binding.id);
  db.prepare("INSERT INTO binding_attempts (user_id, inviter_user_id, binding_type, result, detail, created_at) VALUES (?,?,?,?,?,?)")
    .run(userId, binding.inviter_user_id, 'distributor', 'rejected', `管理员 ${operator} 解除分销关系`, nowTs());
  return { success: true, message: '已解除分销关系' };
}

// ---------- 查询 ----------

/** 获取购买归属链：buyer → 归属人（分佣用户） → 归属人的上级 */
export function getBuyerChain(db: DB, userId: string): { owner: any | null; upline: any | null } {
  const binding = db
    .prepare("SELECT * FROM bindings WHERE user_id = ? AND binding_type = 'buyer'")
    .get(userId) as any;
  if (!binding) return { owner: null, upline: null };
  // 检查过期
  if (binding.expires_at && binding.expires_at < nowTs()) {
    return { owner: null, upline: null };
  }
  const owner = getUser(db, binding.inviter_user_id);
  if (!owner) return { owner: null, upline: null };
  // 查 owner 的分销上级（L2→L1）
  const distBinding = db
    .prepare("SELECT * FROM bindings WHERE user_id = ? AND binding_type = 'distributor'")
    .get(owner.user_id) as any;
  const upline = distBinding ? getUser(db, distBinding.inviter_user_id) : null;
  return { owner, upline };
}

/** 获取用户的分销上级（L2 的 L1） */
export function getDistributorUpline(db: DB, userId: string): any | null {
  const binding = db
    .prepare("SELECT * FROM bindings WHERE user_id = ? AND binding_type = 'distributor'")
    .get(userId) as any;
  return binding ? getUser(db, binding.inviter_user_id) : null;
}

/** 获取某用户的下线分销用户列表 */
export function getDistributorDownlines(db: DB, userId: string): any[] {
  return db
    .prepare("SELECT * FROM bindings WHERE inviter_user_id = ? AND binding_type = 'distributor' ORDER BY bound_at DESC")
    .all(userId);
}

// ---------- 自动过期 ----------

/** 清理过期的 buyer 绑定（可由定时任务或惰性触发） */
export function cleanExpiredBindings(db: DB): number {
  const result = db
    .prepare("DELETE FROM bindings WHERE binding_type = 'buyer' AND expires_at IS NOT NULL AND expires_at < ?")
    .run(nowTs());
  return result.changes;
}

// ---------- 注册事件 ----------

export function recordRegistration(
  db: DB,
  input: { userId: string; visitorId?: string; openid?: string; phone?: string; ts?: number }
): { duplicate?: boolean } {
  ensureUser(db, { userId: input.userId, openid: input.openid, phone: input.phone, ts: input.ts });
  const existing = db.prepare('SELECT * FROM registration_events WHERE user_id = ?').get(input.userId);
  if (existing) return { duplicate: true };
  const binding = db
    .prepare("SELECT * FROM bindings WHERE user_id = ? AND binding_type = 'buyer'")
    .get(input.userId) as any;
  db.prepare('INSERT INTO registration_events (inviter_user_id, user_id, visitor_id, ts) VALUES (?,?,?,?)').run(
    binding ? binding.inviter_user_id : null,
    input.userId,
    input.visitorId ?? null,
    input.ts ?? nowTs()
  );
  return {};
}

// ---------- 归属查询 ----------

export function attributionQuery(
  db: DB,
  opts: { userId?: string; orderNo?: string; visitorId?: string; code?: string }
): any {
  const result: any = {
    queryType: null, // user | code | order | visitor
    user: null,
    code: null,
    codeType: null, // material（物料码/兑换码） | invite（邀请码）
    card: null, // 卡池记录（该码在 material_cards 里时）
    buyerBinding: null, // 该用户作为买家的购买归属（归属人是谁）
    distributorBinding: null, // 该用户的分销上级
    downlines: [], // 该用户发展的二级下线
    lockedBuyers: [], // 该用户锁住的买家
    order: null,
    commissions: [],
    scanEvents: [],
    attempts: [],
    scanSummary: null,
  };

  let targetUserId: string | undefined = opts.userId || undefined;

  // ---- 按物料码 / 邀请码查：解析出码主 ----
  if (opts.code) {
    const code = String(opts.code).trim();
    result.queryType = 'code';
    result.code = code;
    const card = db.prepare('SELECT * FROM material_cards WHERE code = ?').get(code) as any;
    if (card) {
      result.card = {
        id: card.id,
        code: card.code,
        status: card.status,
        owner_user_id: card.owner_user_id,
        batch_id: card.batch_id,
        claimed_at: card.claimed_at,
      };
    }
    const byMaterial = db.prepare('SELECT * FROM users WHERE material_code = ?').get(code) as any;
    if (byMaterial) {
      result.codeType = 'material';
      targetUserId = byMaterial.user_id;
    } else {
      const byInvite = db.prepare('SELECT * FROM users WHERE invite_code = ?').get(code) as any;
      if (byInvite) {
        result.codeType = 'invite';
        targetUserId = byInvite.user_id;
      }
    }
  }

  // ---- 用户维度（直接按编号，或码解析出的码主） ----
  if (targetUserId) {
    if (!result.queryType) result.queryType = 'user';
    result.user = getUser(db, targetUserId);
    if (result.user) {
      result.buyerBinding =
        db.prepare("SELECT * FROM bindings WHERE user_id = ? AND binding_type = 'buyer'").get(targetUserId) ?? null;
      result.distributorBinding =
        db.prepare("SELECT * FROM bindings WHERE user_id = ? AND binding_type = 'distributor'").get(targetUserId) ?? null;
      result.downlines = db
        .prepare(
          `SELECT b.*, u.name AS user_name, u.phone AS user_phone, u.distributor_tier, u.role_name
           FROM bindings b LEFT JOIN users u ON u.user_id = b.user_id
           WHERE b.inviter_user_id = ? AND b.binding_type = 'distributor' ORDER BY b.id DESC LIMIT 200`
        )
        .all(targetUserId);
      result.lockedBuyers = db
        .prepare(
          `SELECT b.*, u.name AS buyer_name, u.phone AS buyer_phone
           FROM bindings b LEFT JOIN users u ON u.user_id = b.user_id
           WHERE b.inviter_user_id = ? AND b.binding_type = 'buyer' ORDER BY b.bound_at DESC LIMIT 200`
        )
        .all(targetUserId);
      result.attempts = db
        .prepare('SELECT * FROM binding_attempts WHERE user_id = ? ORDER BY id DESC LIMIT 50')
        .all(targetUserId);
      const sum = db
        .prepare('SELECT COUNT(*) AS n, COUNT(DISTINCT visitor_id) AS v FROM scan_events WHERE user_id = ?')
        .get(targetUserId) as any;
      result.scanSummary = { totalScans: sum.n, totalVisitors: sum.v };
    }
  }

  // ---- 订单维度 ----
  if (opts.orderNo) {
    if (!result.queryType) result.queryType = 'order';
    const order = db.prepare('SELECT * FROM order_snapshots WHERE order_no = ?').get(opts.orderNo) as any;
    if (order) {
      result.order = order;
      result.commissions = db
        .prepare('SELECT * FROM commissions WHERE order_no = ? ORDER BY level')
        .all(opts.orderNo);
      result.chain = getBuyerChain(db, order.user_id);
    }
  }

  // ---- 访客维度：扫码记录 + 该访客注册的用户（若有） ----
  if (opts.visitorId) {
    if (!result.queryType) result.queryType = 'visitor';
    result.scanEvents = db
      .prepare(
        `SELECT s.*, u.name AS owner_name, u.user_id AS owner_user_id
         FROM scan_events s LEFT JOIN users u ON u.user_id = s.user_id
         WHERE s.visitor_id = ? ORDER BY s.ts ASC LIMIT 200`
      )
      .all(opts.visitorId);
    // 访客注册后关联到用户：补查该用户维度信息
    const reg = db.prepare('SELECT * FROM registration_events WHERE visitor_id = ? LIMIT 1').get(opts.visitorId) as any;
    if (reg?.user_id && !result.user) {
      const u = getUser(db, reg.user_id);
      if (u) {
        result.user = u;
        result.buyerBinding =
          db.prepare("SELECT * FROM bindings WHERE user_id = ? AND binding_type = 'buyer'").get(u.user_id) ?? null;
        result.distributorBinding =
          db.prepare("SELECT * FROM bindings WHERE user_id = ? AND binding_type = 'distributor'").get(u.user_id) ?? null;
        result.attempts = db
          .prepare('SELECT * FROM binding_attempts WHERE user_id = ? ORDER BY id DESC LIMIT 50')
          .all(u.user_id);
      }
    }
  }

  return result;
}
