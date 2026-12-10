// 归属绑定域：首次有效来源为准；不可覆盖、不可删除；所有尝试留痕。
import type { DB } from '../db.js';
import { nowTs } from '../config.js';

export interface BindingRow {
  id: number;
  user_id: string;
  guide_id: number;
  guide_no: string;
  source_type: 'scan' | 'manual';
  source_ref: string;
  first_source_at: number;
  bound_at: number;
  created_at: number;
}

/** 听着游上报扫码：记入原始扫码事件（统计时按导游×访客×日去重） */
export function recordScan(
  db: DB,
  input: { code: string; visitorId: string; ts?: number }
): { guideId: number; guideNo: string; guideName: string } {
  const card = db
    .prepare('SELECT * FROM guide_cards WHERE code = ? AND disabled_at IS NULL')
    .get(input.code) as any;
  if (!card) throw new Error('无效的导游码：' + input.code);
  const guide = db.prepare('SELECT * FROM guides WHERE id = ?').get(card.guide_id) as any;
  if (!guide || guide.status === 'terminated') {
    throw new Error('该导游码当前不可用');
  }
  db.prepare('INSERT INTO scan_events (guide_id, code, visitor_id, ts) VALUES (?,?,?,?)').run(
    card.guide_id,
    input.code,
    input.visitorId,
    input.ts ?? nowTs()
  );
  return { guideId: card.guide_id, guideNo: guide.guide_no, guideName: guide.display_name };
}

function firstScanOfVisitor(db: DB, visitorId: string): any | undefined {
  return db
    .prepare('SELECT * FROM scan_events WHERE visitor_id = ? ORDER BY ts ASC, id ASC LIMIT 1')
    .get(visitorId) as any;
}

function createBinding(
  db: DB,
  userId: string,
  guideId: number,
  sourceType: 'scan' | 'manual',
  sourceRef: string,
  firstSourceAt: number,
  visitorId?: string
): BindingRow {
  const guide = db.prepare('SELECT * FROM guides WHERE id = ?').get(guideId) as any;
  db.prepare(
    `INSERT INTO bindings (user_id, guide_id, guide_no, visitor_id, source_type, source_ref, first_source_at, bound_at, created_at)
     VALUES (?,?,?,?,?,?,?,?,?)`
  ).run(userId, guideId, guide.guide_no, visitorId ?? null, sourceType, sourceRef, firstSourceAt, nowTs(), nowTs());
  return db.prepare('SELECT * FROM bindings WHERE user_id = ?').get(userId) as BindingRow;
}

/**
 * 注册成功时正式建立邀请关系（听着游上报）。
 * 已有绑定 → 保留首次归属不覆盖（A02）；未注册游客的首次扫码来源在 scan_events 中。
 */
export function bindUser(
  db: DB,
  input: { userId: string; visitorId?: string; guideCode?: string }
): { created: boolean; binding: BindingRow | null } {
  const existing = db.prepare('SELECT * FROM bindings WHERE user_id = ?').get(input.userId) as BindingRow | undefined;
  if (existing) {
    const guide = db.prepare('SELECT * FROM guides WHERE id = ?').get(existing.guide_id) as any;
    db.prepare('INSERT INTO binding_attempts (user_id, guide_id, result, detail, created_at) VALUES (?,?,?,?,?)').run(
      input.userId,
      existing.guide_id,
      'kept_existing',
      `已有绑定导游 ${existing.guide_no}，后续扫码不改绑`,
      nowTs()
    );
    return { created: false, binding: existing };
  }
  let guideId: number | null = null;
  let sourceRef = '';
  let firstSourceAt = nowTs();
  if (input.guideCode) {
    const card = db
      .prepare('SELECT * FROM guide_cards WHERE code = ? AND disabled_at IS NULL')
      .get(input.guideCode) as any;
    if (card) {
      guideId = card.guide_id;
      sourceRef = `扫导游码 ${input.guideCode}`;
    }
  }
  if (guideId === null && input.visitorId) {
    const first = firstScanOfVisitor(db, input.visitorId);
    if (first) {
      guideId = first.guide_id;
      firstSourceAt = first.ts;
      sourceRef = `首次扫码（访客 ${input.visitorId}，${new Date(first.ts).toISOString()}，导游码 ${first.code}）`;
    }
  }
  if (guideId === null) {
    return { created: false, binding: null };
  }
  const binding = createBinding(db, input.userId, guideId, 'scan', sourceRef, firstSourceAt, input.visitorId);
  db.prepare('INSERT INTO binding_attempts (user_id, guide_id, result, detail, created_at) VALUES (?,?,?,?,?)').run(
    input.userId,
    guideId,
    'created',
    sourceRef,
    nowTs()
  );
  return { created: true, binding };
}

/** 后台留痕修正：仅允许为从未绑定的用户补录归属；不删除、不覆盖任何历史来源 */
export function manualBind(
  db: DB,
  input: { userId: string; guideId: number; reason: string },
  operator: string
): { created: boolean; binding: BindingRow | null } {
  const existing = db.prepare('SELECT * FROM bindings WHERE user_id = ?').get(input.userId) as BindingRow | undefined;
  if (existing) {
    db.prepare('INSERT INTO binding_attempts (user_id, guide_id, result, detail, created_at) VALUES (?,?,?,?,?)').run(
      input.userId,
      input.guideId,
      'kept_existing',
      `后台修正被拒绝：已有绑定导游 ${existing.guide_no}（首次归属不覆盖）`,
      nowTs()
    );
    return { created: false, binding: existing };
  }
  const binding = createBinding(
    db,
    input.userId,
    input.guideId,
    'manual',
    `后台补录（${operator}）：${input.reason}`,
    nowTs()
  );
  db.prepare('INSERT INTO binding_attempts (user_id, guide_id, result, detail, created_at) VALUES (?,?,?,?,?)').run(
    input.userId,
    input.guideId,
    'created',
    `后台补录：${input.reason}`,
    nowTs()
  );
  return { created: true, binding };
}

/**
 * 注册事件（听着游后端上报）：注册作为独立指标，与扫码、绑定分开统计。
 * 归属解析：已有绑定 → 该导游；否则访客首次扫码 → 该导游；都无则不归属。
 * 幂等：一人只记一次注册。
 */
export function recordRegistration(
  db: DB,
  input: { userId: string; visitorId?: string; ts?: number }
): { attributed: boolean; guideId?: number; duplicate?: boolean } {
  const existing = db
    .prepare('SELECT * FROM registration_events WHERE user_id = ?')
    .get(input.userId) as any;
  if (existing) return { attributed: true, guideId: existing.guide_id, duplicate: true };
  let guideId: number | null = null;
  const binding = db.prepare('SELECT * FROM bindings WHERE user_id = ?').get(input.userId) as any;
  if (binding) {
    guideId = binding.guide_id;
  } else if (input.visitorId) {
    const first = firstScanOfVisitor(db, input.visitorId);
    if (first) guideId = first.guide_id;
  }
  if (guideId === null) return { attributed: false };
  db.prepare('INSERT INTO registration_events (guide_id, user_id, visitor_id, ts) VALUES (?,?,?,?)').run(
    guideId,
    input.userId,
    input.visitorId ?? null,
    input.ts ?? nowTs()
  );
  return { attributed: true, guideId };
}

export function attributionQuery(
  db: DB,
  opts: { guideId?: number; userId?: string; orderNo?: string; visitorId?: string }
): any {
  const result: any = { binding: null, attempts: [], order: null, commission: null, scanSummary: null };
  if (opts.userId) {
    result.binding = db.prepare('SELECT * FROM bindings WHERE user_id = ?').get(opts.userId) ?? null;
    result.attempts = db
      .prepare('SELECT * FROM binding_attempts WHERE user_id = ? ORDER BY id DESC LIMIT 50')
      .all(opts.userId);
  }
  if (opts.orderNo) {
    const order = db.prepare('SELECT * FROM order_snapshots WHERE order_no = ?').get(opts.orderNo) as any;
    if (order) {
      result.order = order;
      result.binding = db.prepare('SELECT * FROM bindings WHERE user_id = ?').get(order.user_id) ?? null;
      result.commission = db.prepare('SELECT * FROM commissions WHERE order_no = ?').get(opts.orderNo) ?? null;
    }
  }
  if (opts.visitorId) {
    // 注册前扫码全记录（争议处理：这个访客扫过哪些码、什么时间）
    result.scanEvents = db
      .prepare(
        `SELECT s.*, g.guide_no, g.display_name AS guide_name, g.status AS guide_status
         FROM scan_events s LEFT JOIN guides g ON g.id = s.guide_id
         WHERE s.visitor_id = ? ORDER BY s.ts ASC LIMIT 200`
      )
      .all(opts.visitorId);
    // 已注册绑定的直接关联；未注册则只有扫码记录
    result.binding =
      db.prepare('SELECT * FROM bindings WHERE visitor_id = ?').get(opts.visitorId) ?? result.binding;
  }
  if (opts.guideId) {
    result.bindings = db
      .prepare('SELECT * FROM bindings WHERE guide_id = ? ORDER BY id DESC LIMIT 100')
      .all(opts.guideId);
    result.scanSummary = {
      totalVisitors: (
        db
          .prepare('SELECT COUNT(DISTINCT visitor_id) AS n FROM scan_events WHERE guide_id = ?')
          .get(opts.guideId) as any
      ).n,
      totalScans: (
        db.prepare('SELECT COUNT(*) AS n FROM scan_events WHERE guide_id = ?').get(opts.guideId) as any
      ).n,
    };
  }
  return result;
}
