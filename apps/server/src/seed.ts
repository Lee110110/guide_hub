// 种子数据（分佣用户统一模型：账号/状态挂用户）
import fs from 'node:fs';
import { openDb, type DB } from './db.js';
import { config } from './config.js';
import { hashPassword } from './auth.js';
import { ensureUser, bindBuyer, bindDistributor } from './domain/bindings.js';
import { createRole, createRule } from './domain/distributors.js';
import { createAccount } from './domain/accounts.js';
import { onOrderPaid } from './domain/orders.js';
import { runSettlementScan } from './domain/commissions.js';
import { setSetting } from './domain/settings.js';

const DAY = 86_400_000;

export function seedBase(db: DB): void {
  const admins = [
    { username: 'admin', password: 'admin123', displayName: '管理员', role: 'admin' },
    { username: 'finance', password: 'finance123', displayName: '财务', role: 'finance' },
    { username: 'operator', password: 'operator123', displayName: '运营', role: 'operator' },
  ];
  for (const u of admins) {
    db.prepare('INSERT INTO admin_users (username, password_hash, display_name, role, created_at) VALUES (?,?,?,?,?)')
      .run(u.username, hashPassword(u.password), u.displayName, u.role, Date.now());
  }
  // 规则 + 角色（角色绑定规则）
  const goldRule = createRule(db, { title: '金牌比例', level1Bps: 1000, level2Bps: 500, description: '金牌身份专属费率' });
  const defaultRule = createRule(db, { title: '标准比例', level1Bps: 700, level2Bps: 300, description: '默认费率' });
  const l2Rule = createRule(db, { title: '二级比例', level1Bps: 500, level2Bps: 200, description: '二级默认费率' });
  createRole(db, { roleName: 'l1_gold', description: '一级·金牌', ruleId: goldRule.id });
  createRole(db, { roleName: 'l1_default', description: '一级·默认', ruleId: defaultRule.id });
  createRole(db, { roleName: 'l2_default', description: '二级·默认', ruleId: l2Rule.id });
  // 设置
  setSetting(db, 'lock_in_days', '90');
  setSetting(db, 'upgrade_order_threshold', '500');
}

function fullSeed(db: DB): void {
  const now = Date.now();

  // 用户链：A(l1) ← B(l2) ← C(普通)
  ensureUser(db, { userId: 'u-a', name: '张伟', openid: 'oMock_a', ts: now - 30 * DAY });
  ensureUser(db, { userId: 'u-b', name: '李婷', openid: 'oMock_b', ts: now - 29 * DAY });
  ensureUser(db, { userId: 'u-c', name: '王强', openid: 'oMock_c', ts: now - 28 * DAY });
  db.prepare("UPDATE users SET phone = '13800000001' WHERE user_id = 'u-a'").run();
  db.prepare("UPDATE users SET phone = '13800000002' WHERE user_id = 'u-b'").run();

  // A 是一级（直接设 tier）
  db.prepare("UPDATE users SET distributor_tier = 'l1', role_name = 'l1_gold' WHERE user_id = 'u-a'").run();
  // B 扫 A 的邀请码 → 成为二级
  const a = db.prepare('SELECT invite_code FROM users WHERE user_id = ?').get('u-a') as any;
  bindDistributor(db, { userId: 'u-b', inviteCode: a.invite_code });
  db.prepare("UPDATE users SET role_name = 'l2_default' WHERE user_id = 'u-b'").run();

  // C 扫 B 的物料码 → 建立购买归属
  const b = db.prepare('SELECT material_code FROM users WHERE user_id = ?').get('u-b') as any;
  bindBuyer(db, { userId: 'u-c', materialCode: b.material_code });

  // 工作台账号（A/B 可登录 H5 工作台）
  createAccount(db, { userId: 'u-a', username: '13800000001', initialPassword: 'hp5uuhh78u', mustChangePassword: false });
  createAccount(db, { userId: 'u-b', username: '13800000002', initialPassword: 'lt123456', mustChangePassword: false });

  // 订单：C 购买 → B 拿 L1（5%），A 拿 L2（5% 金牌角色的 L2）
  onOrderPaid(db, { orderNo: 'DEMO-1', transactionId: 'TX1', userId: 'u-c', orderType: 'base', goodsName: '故宫导览', paidFen: 1000, paidAt: now - 20 * DAY, benefitOpened: true, channelSettled: true });
  runSettlementScan(db, undefined, 'seed');

  console.log('—— 演示账号 ——');
  console.log('后台: admin/admin123  finance/finance123  operator/operator123');
  console.log('工作台: 13800000001/hp5uuhh78u（张伟·一级金牌）  13800000002/lt123456（李婷·二级）');
  console.log('用户: u-a(一级金牌) u-b(二级) u-c(普通)');
  console.log('角色: l1_gold(10%+5%) l1_default(7%+3%) l2_default(5%+2%)');
}

const isMain = process.argv[1] && import.meta.url === new URL(`file:///${process.argv[1].replace(/\\/g, '/')}`).href;

if (isMain) {
  const force = process.argv.includes('--force');
  if (force) {
    for (const suffix of ['', '-wal', '-shm']) {
      const f = config.dbFile + suffix;
      if (fs.existsSync(f)) fs.rmSync(f);
    }
  }
  const db = openDb();
  const hasData = (db.prepare('SELECT COUNT(*) AS n FROM admin_users').get() as any).n > 0;
  if (hasData) {
    console.log('数据库已初始化。需要重置请执行: pnpm seed --force');
  } else {
    seedBase(db);
    fullSeed(db);
    console.log('种子数据完成。');
  }
  db.close();
}
