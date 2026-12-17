// 绑定域（全员二级分销）：用户身份/邀请码/邀请绑定/两级链。
// 规则：首次归属不可改、不可自绑；来源在服务端留痕；锁客期由订单域判定。
import type { DB } from '../db.js';
import { nowTs, randCode } from '../config.js';

export interface BindingRow {
  id: number;
  user_id: string;
  inviter_user_id: string;
  visitor_id: string | null;
  source_type: 'scan' | 'manual';
  source_ref: string;
  first_source_at: number;
  bound_at: number;
  created_at: number;
}

// ---------- 用户与邀请码 ----------

function uniqueInviteCode(db: DB): string {
  for (;;) {
    const code = randCode(6);
    if (!db.prepare('SELECT 1 FROM users WHERE invite_code = ?').get(code)) return code;
  }
}

/** 确保用户存在（注册上报/订单等入口都会调）；幂等，openid/姓名只补不覆盖 */
export function ensureUser(
  db: DB,
  input: { userId: string; openid?: string; name?: string; ts?: number }
): void {
  const existing = db.prepare('SELECT * FROM users WHERE user_id = ?').get(input.userId) as any;
  if (!existing) {
    db.prepare(
      `INSERT INTO users (user_id, openid, name, invite_code, registered_at, created_at)
       VALUES (?,?,?,?,?,?)`
    ).run(
      input.userId,
      input.openid ?? null,
      input.name ?? null,
      uniqueInviteCode(db),
      input.ts ?? nowTs(),
      nowTs()
    );
    return;
  }
  const patch: string[] = [];
  const params: unknown[] = [];
  if (input.openid && !existing.openid) {
    patch.push('openid = ?');
    params.push(input.openid);
  }
  if (input.name && !existing.name) {
    patch.push('name = ?');
    params.push(input.name);
  }
  if (patch.length) {
    db.prepare(`UPDATE users SET ${patch.join(', ')} WHERE user_id = ?`).run(...params, input.userId);
  }
}

export function getUser(db: DB, userId: string): any {
  return db.prepare('SELECT * FROM users WHERE user_id = ?').get(userId) ?? null;
}

/** 解析邀请码 → 邀请人用户（用户码优先；兼容导游手卡码 → 导游关联用户） */
export function resolveCode(db: DB, code: string): any | null {
  const byUser = db.prepare('SELECT * FROM users WHERE invite_code = ?').get(code) as any;
  if (byUser) return byUser;
  const card = db.prepare('SELECT * FROM guide_cards WHERE code = ? AND disabled_at IS NULL').get(code) as any;
  if (card) {
    const acc = db.prepare('SELECT platform_user_id FROM guide_accounts WHERE guide_id = ?').get(card.guide_id) as any;
    if (acc?.platform_user_id) {
      return getUser(db, acc.platform_user_id);
    }
  }
  return null;
}

// ---------- 扫码与绑定 ----------

/** 扫码上报（code = 邀请人用户的邀请码）；记原始扫码事件 */
export function recordScan(
  db: DB,
  input: { code: string; visitorId: string; ts?: number }
): { inviterUserId: string; inviteCode: string } {
  const inviter = resolveCode(db, input.code);
  if (!inviter) throw new Error('无效的邀请码：' + input.code);
  ensureUser(db, { userId: inviter.user_id });
  db.prepare('INSERT INTO scan_events (user_id, code, visitor_id, ts) VALUES (?,?,?,?)').run(
    inviter.user_id,
    input.code,
    input.visitorId,
    input.ts ?? nowTs()
  );
  return { inviterUserId: inviter.user_id, inviteCode: input.code };
}

function firstScanOfVisitor(db: DB, visitorId: string): any | undefined {
  return db
    .prepare('SELECT * FROM scan_events WHERE visitor_id = ? ORDER BY ts ASC, id ASC LIMIT 1')
    .get(visitorId) as any;
}

function createBinding(
  db: DB,
  userId: string,
  inviterUserId: string,
  sourceType: 'scan' | 'manual',
  sourceRef: string,
  firstSourceAt: number,
  visitorId?: string
): BindingRow {
  db.prepare(
    `INSERT INTO bindings (user_id, inviter_user_id, visitor_id, source_type, source_ref, first_source_at, bound_at, created_at)
     VALUES (?,?,?,?,?,?,?,?)`
  ).run(userId, inviterUserId, visitorId ?? null, sourceType, sourceRef, firstSourceAt, nowTs(), nowTs());
  return db.prepare('SELECT * FROM bindings WHERE user_id = ?').get(userId) as BindingRow;
}

function logAttempt(db: DB, userId: string, inviterUserId: string, result: string, detail: string): void {
  db.prepare('INSERT INTO binding_attempts (user_id, inviter_user_id, result, detail, created_at) VALUES (?,?,?,?,?)').run(
    userId, inviterUserId, result, detail, nowTs()
  );
}

/**
 * 建立邀请绑定（听着游上报）：首次归属、不可自绑、不可覆盖。
 * inviter 解析：显式 code 优先；否则访客首次扫码。
 */
export function bindUser(
  db: DB,
  input: { userId: string; visitorId?: string; code?: string }
): { created: boolean; binding: BindingRow | null; reason?: string } {
  ensureUser(db, { userId: input.userId });
  const existing = db.prepare('SELECT * FROM bindings WHERE user_id = ?').get(input.userId) as BindingRow | undefined;
  if (existing) {
    logAttempt(db, input.userId, existing.inviter_user_id, 'kept_existing', '已有邀请人，不改绑（首次归属）');
    return { created: false, binding: existing };
  }
  let inviter: any = null;
  let sourceRef = '';
  let firstSourceAt = nowTs();
  if (input.code) {
    inviter = resolveCode(db, input.code);
    if (inviter) sourceRef = `扫邀请码 ${input.code}`;
  }
  if (!inviter && input.visitorId) {
    const first = firstScanOfVisitor(db, input.visitorId);
    if (first) {
      inviter = getUser(db, first.user_id);
      firstSourceAt = first.ts;
      sourceRef = `首次扫码（访客 ${input.visitorId}，${new Date(first.ts).toISOString()}，邀请码 ${first.code}）`;
    }
  }
  if (!inviter) return { created: false, binding: null, reason: '无邀请来源' };
  if (inviter.user_id === input.userId) {
    logAttempt(db, input.userId, input.userId, 'rejected', '自绑拒绝：不能扫自己的码');
    return { created: false, binding: null, reason: '不能绑定自己（自购不分佣）' };
  }
  const binding = createBinding(db, input.userId, inviter.user_id, 'scan', sourceRef, firstSourceAt, input.visitorId);
  logAttempt(db, input.userId, inviter.user_id, 'created', sourceRef);
  return { created: true, binding };
}

/** 后台留痕修正：仅允许为从未绑定的用户补录邀请人；已有绑定一律拒绝 */
export function manualBind(
  db: DB,
  input: { userId: string; inviterUserId: string; reason: string },
  operator: string
): { created: boolean; binding: BindingRow | null } {
  ensureUser(db, { userId: input.userId });
  ensureUser(db, { userId: input.inviterUserId });
  const existing = db.prepare('SELECT * FROM bindings WHERE user_id = ?').get(input.userId) as BindingRow | undefined;
  if (existing) {
    logAttempt(db, input.userId, input.inviterUserId, 'kept_existing', `后台修正被拒绝：已有邀请人（不覆盖）`);
    return { created: false, binding: existing };
  }
  if (input.userId === input.inviterUserId) {
    logAttempt(db, input.userId, input.inviterUserId, 'rejected', '自绑拒绝');
    return { created: false, binding: null };
  }
  const binding = createBinding(
    db,
    input.userId,
    input.inviterUserId,
    'manual',
    `后台补录（${operator}）：${input.reason}`,
    nowTs()
  );
  logAttempt(db, input.userId, input.inviterUserId, 'created', `后台补录：${input.reason}`);
  return { created: true, binding };
}

/** 注册事件（带 openid 建立用户身份；按邀请人归属统计） */
export function recordRegistration(
  db: DB,
  input: { userId: string; visitorId?: string; openid?: string; ts?: number }
): { attributed: boolean; inviterUserId?: string; duplicate?: boolean } {
  ensureUser(db, { userId: input.userId, openid: input.openid, ts: input.ts });
  const existing = db.prepare('SELECT * FROM registration_events WHERE user_id = ?').get(input.userId) as any;
  if (existing) return { attributed: true, inviterUserId: existing.inviter_user_id ?? undefined, duplicate: true };
  const binding = db.prepare('SELECT * FROM bindings WHERE user_id = ?').get(input.userId) as any;
  const inviterUserId = binding ? binding.inviter_user_id : null;
  db.prepare('INSERT INTO registration_events (inviter_user_id, user_id, visitor_id, ts) VALUES (?,?,?,?)').run(
    inviterUserId,
    input.userId,
    input.visitorId ?? null,
    input.ts ?? nowTs()
  );
  return { attributed: !!inviterUserId, inviterUserId: inviterUserId ?? undefined };
}

/** 两级邀请链：L1 = 邀请人；L2 = 邀请人的邀请人 */
export function getChain(db: DB, userId: string): { l1: any | null; l2: any | null } {
  const b1 = db.prepare('SELECT * FROM bindings WHERE user_id = ?').get(userId) as any;
  if (!b1) return { l1: null, l2: null };
  const l1 = getUser(db, b1.inviter_user_id);
  const b2 = db.prepare('SELECT * FROM bindings WHERE user_id = ?').get(b1.inviter_user_id) as any;
  const l2 = b2 ? getUser(db, b2.inviter_user_id) : null;
  return { l1: l1 ?? null, l2: l2 ?? null };
}

// ---------- 归属查询 ----------

export function attributionQuery(
  db: DB,
  opts: { userId?: string; orderNo?: string; visitorId?: string; inviterUserId?: string }
): any {
  const result: any = { binding: null, chain: null, attempts: [], order: null, commissions: [], scanSummary: null };
  if (opts.userId) {
    result.user = getUser(db, opts.userId);
    result.binding = db.prepare('SELECT * FROM bindings WHERE user_id = ?').get(opts.userId) ?? null;
    result.chain = getChain(db, opts.userId);
    result.attempts = db
      .prepare('SELECT * FROM binding_attempts WHERE user_id = ? ORDER BY id DESC LIMIT 50')
      .all(opts.userId);
  }
  if (opts.orderNo) {
    const order = db.prepare('SELECT * FROM order_snapshots WHERE order_no = ?').get(opts.orderNo) as any;
    if (order) {
      result.order = order;
      result.chain = getChain(db, order.user_id);
      result.commissions = db
        .prepare('SELECT * FROM commissions WHERE order_no = ? ORDER BY level')
        .all(opts.orderNo);
    }
  }
  if (opts.inviterUserId) {
    result.invitees = db
      .prepare('SELECT * FROM bindings WHERE inviter_user_id = ? ORDER BY id DESC LIMIT 200')
      .all(opts.inviterUserId);
    result.scanSummary = {
      totalVisitors: (
        db.prepare('SELECT COUNT(DISTINCT visitor_id) AS n FROM scan_events WHERE user_id = ?').get(opts.inviterUserId) as any
      ).n,
      totalScans: (
        db.prepare('SELECT COUNT(*) AS n FROM scan_events WHERE user_id = ?').get(opts.inviterUserId) as any
      ).n,
    };
  }
  if (opts.visitorId) {
    result.scanEvents = db
      .prepare(
        `SELECT s.*, u.invite_code AS inviter_code, u.name AS inviter_name
         FROM scan_events s LEFT JOIN users u ON u.user_id = s.user_id
         WHERE s.visitor_id = ? ORDER BY s.ts ASC LIMIT 200`
      )
      .all(opts.visitorId);
    const first = firstScanOfVisitor(db, opts.visitorId);
    if (first) {
      result.binding =
        db.prepare('SELECT * FROM bindings WHERE user_id = ?').get(result.binding?.user_id ?? '') ?? result.binding;
    }
  }
  return result;
}
