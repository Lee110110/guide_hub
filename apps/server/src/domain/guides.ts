import type { DB } from '../db.js';
import { randCode, nowTs } from '../config.js';
import { hashPassword } from '../auth.js';
import { ensureBalance } from '../db.js';
import { resolveRule } from './orders.js';
import { resolveWechatOpenId } from './wechatAuthAdapter.js';

export interface GuideRow {
  id: number;
  guide_no: string;
  display_name: string;
  phone: string;
  scenic_areas: string;
  operator_name: string;
  status: 'active' | 'paused' | 'terminated';
  allow_withdrawal: number;
  cooperation_notes: string;
  created_at: number;
  updated_at: number;
}

export function getGuide(db: DB, id: number): GuideRow | undefined {
  return db.prepare('SELECT * FROM guides WHERE id = ?').get(id) as GuideRow | undefined;
}

export function listGuides(db: DB, opts: { status?: string; q?: string } = {}): any[] {
  const cond: string[] = [];
  const params: unknown[] = [];
  if (opts.status) {
    cond.push('g.status = ?');
    params.push(opts.status);
  }
  if (opts.q) {
    cond.push('(g.guide_no LIKE ? OR g.display_name LIKE ? OR g.phone LIKE ?)');
    const like = `%${opts.q}%`;
    params.push(like, like, like);
  }
  const where = cond.length ? `WHERE ${cond.join(' AND ')}` : '';
  return db
    .prepare(
      `SELECT g.*, b.pending_settle_fen, b.withdrawable_fen, b.frozen_fen, b.pending_deduct_fen, b.occupied_fen, b.paid_out_fen
       FROM guides g LEFT JOIN guide_balances b ON b.guide_id = g.id ${where} ORDER BY g.id`
    )
    .all(...params);
}

export function nextGuideNo(db: DB): string {
  const row = db.prepare('SELECT COUNT(*) AS n FROM guides').get() as { n: number };
  let seq = row.n + 1;
  for (;;) {
    const no = `G${String(seq).padStart(4, '0')}`;
    if (!db.prepare('SELECT 1 FROM guides WHERE guide_no = ?').get(no)) return no;
    seq++;
  }
}

function uniqueCardCode(db: DB): string {
  for (;;) {
    const code = randCode(6);
    if (!db.prepare('SELECT 1 FROM guide_cards WHERE code = ?').get(code)) return code;
  }
}

/** 创建导游档案 + 登录账号 + 专属码（一码一导游）。初始密码仅本次返回。 */
export function createGuide(
  db: DB,
  input: {
    displayName: string;
    phone: string;
    scenicAreas?: string[];
    operatorName?: string;
    username?: string;
    platformUserId?: string;
    initialPassword?: string;
    note?: string;
  },
  operator: string
): { guide: GuideRow; accountUsername: string; initialPassword: string; code: string } {
  const now = nowTs();
  const guideNo = nextGuideNo(db);
  const info = db
    .prepare(
      `INSERT INTO guides (guide_no, display_name, phone, scenic_areas, operator_name, status, cooperation_notes, created_at, updated_at)
       VALUES (?,?,?,?,?, 'active', ?, ?, ?)`
    )
    .run(
      guideNo,
      input.displayName,
      input.phone,
      JSON.stringify(input.scenicAreas ?? []),
      input.operatorName ?? '',
      JSON.stringify(input.note ? [{ ts: now, by: operator, text: input.note }] : []),
      now,
      now
    );
  const guideId = Number(info.lastInsertRowid);
  ensureBalance(db, guideId);

  const username = input.username || input.phone;
  if (db.prepare('SELECT 1 FROM guide_accounts WHERE username = ?').get(username)) {
    throw new Error('登录名已存在，请更换（同一账号避免重复开通）');
  }
  const initialPassword = input.initialPassword || randCode(10);
  db.prepare(
    `INSERT INTO guide_accounts (guide_id, username, password_hash, platform_user_id, must_change_password, created_at)
     VALUES (?,?,?, ?, 1, ?)`
  ).run(guideId, username, hashPassword(initialPassword), input.platformUserId || null, now);

  const code = uniqueCardCode(db);
  db.prepare(
    `INSERT INTO guide_cards (guide_id, code, template_version, created_at) VALUES (?, ?, 'v1', ?)`
  ).run(guideId, code, now);

  db.prepare(
    `INSERT INTO guide_status_history (guide_id, from_status, to_status, reason, operator, created_at)
     VALUES (?, NULL, 'active', '开通合作', ?, ?)`
  ).run(guideId, operator, now);
  return {
    guide: getGuide(db, guideId)!,
    accountUsername: username,
    initialPassword,
    code,
  };
}

const ALLOWED_TRANSITIONS: Record<string, string[]> = {
  active: ['paused', 'terminated'],
  paused: ['active', 'terminated'],
  terminated: [], // 终止为终态
};

/** 合作状态变更：开通 / 暂停新增推广 / 恢复 / 终止。新增计佣、历史结算、提现权限分别处理。 */
export function changeGuideStatus(
  db: DB,
  guideId: number,
  to: 'active' | 'paused' | 'terminated',
  reason: string,
  operator: string,
  allowWithdrawal?: boolean
): GuideRow {
  const g = getGuide(db, guideId);
  if (!g) throw new Error('导游不存在');
  if (g.status === to) throw new Error('状态未变化');
  if (!ALLOWED_TRANSITIONS[g.status]?.includes(to)) {
    throw new Error(`不允许从 ${g.status} 变更为 ${to}`);
  }
  const now = nowTs();
  db.prepare('UPDATE guides SET status = ?, updated_at = ? WHERE id = ?').run(to, now, guideId);
  if (to === 'terminated' && allowWithdrawal !== undefined) {
    db.prepare('UPDATE guides SET allow_withdrawal = ?, updated_at = ? WHERE id = ?').run(
      allowWithdrawal ? 1 : 0,
      now,
      guideId
    );
  }
  db.prepare(
    `INSERT INTO guide_status_history (guide_id, from_status, to_status, reason, operator, created_at)
     VALUES (?,?,?,?,?,?)`
  ).run(guideId, g.status, to, reason, operator, now);
  return getGuide(db, guideId)!;
}

export function updateGuide(db: DB, guideId: number, patch: Partial<GuideRow> & { note?: string }): GuideRow {
  const g = getGuide(db, guideId);
  if (!g) throw new Error('导游不存在');
  const fields: string[] = [];
  const params: unknown[] = [];
  const setters: [string, unknown][] = [
    ['display_name', patch.display_name],
    ['phone', patch.phone],
    ['scenic_areas', patch.scenic_areas !== undefined ? JSON.stringify(patch.scenic_areas) : undefined],
    ['operator_name', patch.operator_name],
  ];
  for (const [col, val] of setters) {
    if (val !== undefined) {
      fields.push(`${col} = ?`);
      params.push(val);
    }
  }
  if (patch.note) {
    const notes = JSON.parse(g.cooperation_notes || '[]') as any[];
    notes.push({ ts: nowTs(), by: 'operator', text: patch.note });
    fields.push('cooperation_notes = ?');
    params.push(JSON.stringify(notes));
  }
  if (fields.length) {
    fields.push('updated_at = ?');
    params.push(nowTs(), guideId);
    db.prepare(`UPDATE guides SET ${fields.join(', ')} WHERE id = ?`).run(...params);
  }
  return getGuide(db, guideId)!;
}

export function resetGuidePassword(db: DB, guideId: number, operator: string): { username: string; initialPassword: string } {
  const acc = db.prepare('SELECT * FROM guide_accounts WHERE guide_id = ?').get(guideId) as any;
  if (!acc) throw new Error('导游账号不存在');
  const pwd = randCode(10);
  db.prepare('UPDATE guide_accounts SET password_hash = ?, must_change_password = 1 WHERE id = ?').run(
    hashPassword(pwd),
    acc.id
  );
  return { username: acc.username, initialPassword: pwd };
}

export function setGuidePlatformUserId(db: DB, guideId: number, platformUserId: string | null): void {
  db.prepare('UPDATE guide_accounts SET platform_user_id = ? WHERE guide_id = ?').run(
    platformUserId,
    guideId
  );
}

// ---------- 收款微信（提现打款至微信零钱的收款身份） ----------

export function getGuideWechat(db: DB, guideId: number): {
  bound: boolean;
  wxName?: string;
  wxOpenid?: string;
  boundAt?: number;
} {
  const acc = db.prepare('SELECT wx_openid, wx_name, wx_bound_at FROM guide_accounts WHERE guide_id = ?').get(guideId) as any;
  if (!acc || !acc.wx_openid) return { bound: false };
  return { bound: true, wxName: acc.wx_name ?? '', wxOpenid: acc.wx_openid, boundAt: acc.wx_bound_at };
}

/** 绑定收款微信（导游本人操作；已绑定一律拒绝，变更走客服解绑，防盗号改收款人） */
export function bindGuideWechat(
  db: DB,
  guideId: number,
  input: { name: string; code?: string; mode: 'mock' | 'wechat' }
): { bound: boolean; wxName: string; wxOpenid: string; boundAt: number } {
  const existing = getGuideWechat(db, guideId);
  if (existing.bound) {
    throw new Error('已绑定收款微信，变更收款微信请联系平台客服（防止盗号改收款人）');
  }
  if (!input.name || String(input.name).trim().length < 2) {
    throw new Error('请填写收款人实名姓名（打款时用于微信实名校验）');
  }
  const identity = resolveWechatOpenId(input.mode, { code: input.code });
  const now = nowTs();
  db.prepare(
    'UPDATE guide_accounts SET wx_openid = ?, wx_name = ?, wx_bound_at = ? WHERE guide_id = ?'
  ).run(identity.openid, String(input.name).trim(), now, guideId);
  const result = getGuideWechat(db, guideId);
  return { bound: true, wxName: result.wxName!, wxOpenid: result.wxOpenid!, boundAt: now };
}

/** 客服解绑收款微信（仅后台运营操作，留痕；导游被盗号申诉后的处理路径） */
export function unbindGuideWechat(db: DB, guideId: number, operator: string): void {
  const existing = getGuideWechat(db, guideId);
  if (!existing.bound) throw new Error('该导游未绑定收款微信');
  db.prepare(
    'UPDATE guide_accounts SET wx_openid = NULL, wx_name = NULL, wx_bound_at = NULL WHERE guide_id = ?'
  ).run(guideId);
  const g = getGuide(db, guideId);
  db.prepare(
    `INSERT INTO guide_status_history (guide_id, from_status, to_status, reason, operator, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(guideId, g!.status, g!.status, `客服解绑收款微信（原 ${existing.wxName}）`, operator, nowTs());
}

export function guideDetail(db: DB, guideId: number): any {
  const guide = getGuide(db, guideId);
  if (!guide) throw new Error('导游不存在');
  const account = db.prepare('SELECT * FROM guide_accounts WHERE guide_id = ?').get(guideId) as any;
  const card = db.prepare('SELECT * FROM guide_cards WHERE guide_id = ?').get(guideId) as any;
  const balances = db.prepare('SELECT * FROM guide_balances WHERE guide_id = ?').get(guideId) as any;
  const history = db
    .prepare('SELECT * FROM guide_status_history WHERE guide_id = ? ORDER BY id DESC')
    .all(guideId);
  // 当前适用规则：专属优先，全局默认兜底（锁客期字段继承全局默认）
  const rule = resolveRule(db, nowTs(), guideId);
  return {
    guide,
    account: account
      ? {
          username: account.username,
          mustChangePassword: !!account.must_change_password,
          status: account.status,
          lastLoginAt: account.last_login_at,
          platformUserId: account.platform_user_id,
          wxOpenid: account.wx_openid ?? null,
          wxName: account.wx_name ?? null,
          wxBoundAt: account.wx_bound_at ?? null,
        }
      : null,
    card: card ? { code: card.code, templateVersion: card.template_version, createdAt: card.created_at } : null,
    balances: balances ?? null,
    statusHistory: history,
    cooperationNotes: JSON.parse(guide.cooperation_notes || '[]'),
    applicableRule: rule
      ? {
          id: rule.id,
          guideId: rule.guide_id ?? null,
          rateBps: rule.rate_bps,
          waitingDays: rule.waiting_days,
          attributeDays: rule.effective_attribute_days ?? null,
          note: rule.note,
          effectiveFrom: rule.effective_from,
        }
      : null,
  };
}
