// 工作台账号域：分佣用户的 H5 登录账号 + 合作状态。
// 系统只维护「分佣用户」一个主体——账号、状态、物料全部挂在用户上（无导游中间层）。
import type { DB } from '../db.js';
import { randCode, nowTs } from '../config.js';
import { hashPassword } from '../auth.js';

export interface WorkbenchAccountRow {
  id: number;
  user_id: string;
  username: string;
  password_hash: string;
  must_change_password: number;
  status: 'enabled' | 'disabled';
  last_login_at: number | null;
  created_at: number;
}

export function getAccountByUserId(db: DB, userId: string): WorkbenchAccountRow | undefined {
  return db.prepare('SELECT * FROM workbench_accounts WHERE user_id = ?').get(userId) as
    | WorkbenchAccountRow
    | undefined;
}

export function getAccountByUsername(db: DB, username: string): WorkbenchAccountRow | undefined {
  return db.prepare('SELECT * FROM workbench_accounts WHERE username = ?').get(username) as
    | WorkbenchAccountRow
    | undefined;
}

/** 为分佣用户开通工作台账号（一个用户一个账号）。初始密码仅本次返回。 */
export function createAccount(
  db: DB,
  input: { userId: string; username?: string; initialPassword?: string; mustChangePassword?: boolean }
): { account: WorkbenchAccountRow; initialPassword: string } {
  const user = db.prepare('SELECT * FROM users WHERE user_id = ?').get(input.userId) as any;
  if (!user) throw new Error('用户不存在');
  if (getAccountByUserId(db, input.userId)) throw new Error('该用户已有工作台账号（一个用户一个账号）');
  const username = input.username || user.phone || input.userId;
  if (getAccountByUsername(db, username)) throw new Error(`登录名「${username}」已存在，请更换`);
  const initialPassword = input.initialPassword || randCode(10);
  const info = db
    .prepare(
      `INSERT INTO workbench_accounts (user_id, username, password_hash, must_change_password, status, created_at)
       VALUES (?,?,?,?, 'enabled', ?)`
    )
    .run(
      input.userId,
      username,
      hashPassword(initialPassword),
      input.mustChangePassword === false ? 0 : 1,
      nowTs()
    );
  return {
    account: db.prepare('SELECT * FROM workbench_accounts WHERE id = ?').get(Number(info.lastInsertRowid)) as WorkbenchAccountRow,
    initialPassword,
  };
}

/** 重置密码。新密码仅本次返回。 */
export function resetAccountPassword(db: DB, userId: string): { username: string; initialPassword: string } {
  const acc = getAccountByUserId(db, userId);
  if (!acc) throw new Error('该用户无工作台账号');
  const pwd = randCode(10);
  db.prepare('UPDATE workbench_accounts SET password_hash = ?, must_change_password = 1 WHERE id = ?').run(
    hashPassword(pwd),
    acc.id
  );
  return { username: acc.username, initialPassword: pwd };
}

/** 启用/停用登录（停用后无法登录工作台，不影响计佣） */
export function setAccountStatus(db: DB, userId: string, status: 'enabled' | 'disabled'): WorkbenchAccountRow {
  const acc = getAccountByUserId(db, userId);
  if (!acc) throw new Error('该用户无工作台账号');
  db.prepare('UPDATE workbench_accounts SET status = ? WHERE id = ?').run(status, acc.id);
  return getAccountByUserId(db, userId)!;
}

export function updateLastLogin(db: DB, accountId: number): void {
  db.prepare('UPDATE workbench_accounts SET last_login_at = ? WHERE id = ?').run(nowTs(), accountId);
}

// ---------- 合作状态 ----------

const ALLOWED_TRANSITIONS: Record<string, string[]> = {
  active: ['paused', 'terminated'],
  paused: ['active', 'terminated'],
  terminated: [], // 终止为终态
};

/** 合作状态变更：开通 / 暂停新增推广 / 恢复 / 终止。暂停/终止后新订单不计佣，历史佣金不动。 */
export function changeUserStatus(
  db: DB,
  userId: string,
  to: 'active' | 'paused' | 'terminated',
  reason: string,
  operator: string
): any {
  const user = db.prepare('SELECT * FROM users WHERE user_id = ?').get(userId) as any;
  if (!user) throw new Error('用户不存在');
  const from = user.cooperation_status ?? 'active';
  if (from === to) throw new Error('状态未变化');
  if (!ALLOWED_TRANSITIONS[from]?.includes(to)) {
    throw new Error(`不允许从 ${from} 变更为 ${to}`);
  }
  db.prepare('UPDATE users SET cooperation_status = ? WHERE user_id = ?').run(to, userId);
  db.prepare(
    `INSERT INTO user_status_history (user_id, from_status, to_status, reason, operator, created_at)
     VALUES (?,?,?,?,?,?)`
  ).run(userId, from, to, reason, operator, nowTs());
  return db.prepare('SELECT * FROM users WHERE user_id = ?').get(userId);
}

export function listStatusHistory(db: DB, userId: string): any[] {
  return db.prepare('SELECT * FROM user_status_history WHERE user_id = ? ORDER BY id DESC LIMIT 50').all(userId);
}
