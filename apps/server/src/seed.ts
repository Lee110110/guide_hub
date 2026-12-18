// 种子数据：seedBase 供验收脚本复用（管理员 + 规则），full seed 生成可直接演示的数据。
// 分账模式：佣金经微信支付分账打到导游零钱（10% 上限内）；无提现动作。
// 用法：pnpm seed [--force]  (--force 删除现有库重建)
import fs from 'node:fs';
import path from 'node:path';
import { openDb, type DB } from './db.js';
import { config } from './config.js';
import { hashPassword } from './auth.js';
import { createGuide } from './domain/guides.js';
import { ensureUser, getUser, bindUser, recordRegistration } from './domain/bindings.js';
import { runSettlementScan } from './domain/commissions.js';
import { onOrderPaid, markOrderFlag } from './domain/orders.js';
import { registerAfterSale, completeAfterSale } from './domain/afterSales.js';

const DAY = 86_400_000;

export function seedBase(db: DB): void {
  const adminUsers = [
    { username: 'admin', password: 'admin123', displayName: '管理员', role: 'admin' },
    { username: 'finance', password: 'finance123', displayName: '财务', role: 'finance' },
    { username: 'operator', password: 'operator123', displayName: '运营', role: 'operator' },
  ];
  for (const u of adminUsers) {
    db.prepare(
      'INSERT INTO admin_users (username, password_hash, display_name, role, created_at) VALUES (?,?,?,?,?)'
    ).run(u.username, hashPassword(u.password), u.displayName, u.role, Date.now());
  }
  // 上限对齐商户平台配置（分账最大比例 10%）
  db.prepare(
    `INSERT INTO rule_versions (level1_bps, level2_bps, waiting_days, attribute_days, scope, channels, note, effective_from, created_by, created_at)
     VALUES (700, 300, 7, NULL, '["base","membership"]', '[]', '默认规则：一级7%+二级3%（合计10%=分账上限），7天等待', ?, 'seed', ?)`
  ).run(Date.now() - 90 * DAY, Date.now());
  // 全局锁客期（独立于规则版本）
  db.prepare(
    'INSERT OR IGNORE INTO global_settings (key, value, updated_at) VALUES (?, ?, ?)'
  ).run('lock_in_days', '90', Date.now());
}

function fullSeed(db: DB): void {
  const now = Date.now();

  const zhang = createGuide(
    db,
    {
      displayName: '张伟',
      phone: '13800000001',
      scenicAreas: ['故宫', '天坛'],
      operatorName: '运营小王',
      username: '13800000001',
      platformUserId: 'u-guide-zhangwei',
      note: '2026-12 开通合作，默认规则',
    },
    'seed'
  );
  const li = createGuide(
    db,
    {
      displayName: '李婷',
      phone: '13800000002',
      scenicAreas: ['颐和园'],
      operatorName: '运营小王',
      username: '13800000002',
    },
    'seed'
  );
  const wang = createGuide(
    db,
    { displayName: '王强', phone: '13800000003', scenicAreas: ['八达岭长城'], operatorName: '运营小李', username: '13800000003' },
    'seed'
  );
  db.prepare(
    `INSERT INTO guide_status_history (guide_id, from_status, to_status, reason, operator, created_at)
     VALUES (?, 'active', 'paused', '线下带团投诉核实中，暂停新增推广', 'operator', ?)`
  ).run(wang.guide.id, now);
  db.prepare("UPDATE guides SET status = 'paused' WHERE id = ?").run(wang.guide.id);
  createGuide(
    db,
    { displayName: '赵敏', phone: '13800000004', scenicAreas: ['圆明园'], operatorName: '运营小李', username: '13800000004' },
    'seed'
  ).guide;
  db.prepare("UPDATE guides SET status = 'terminated', allow_withdrawal = 1 WHERE id = 4").run();
  db.prepare(
    `INSERT INTO guide_status_history (guide_id, from_status, to_status, reason, operator, created_at)
     VALUES (4, 'active', 'terminated', '合作到期终止（分账接收方已删除）', 'operator', ?)`
  ).run(now);

  // ---- 演示数据（全员分销链：张伟(A) ← 李婷(B) ← 王强(C)，导游作为普通用户参与）----
  // 建立 users：zhang(user A) → li(user B) → wang(user C)；游客 v-001~v-005 绑定到各用户
  ensureUser(db, { userId: 'u-zhang', name: '张伟', openid: 'oMock_zhang', ts: now - 30 * DAY });
  ensureUser(db, { userId: 'u-li', name: '李婷', openid: 'oMock_li', ts: now - 29 * DAY });
  ensureUser(db, { userId: 'u-wang', name: '王强', openid: 'oMock_wang', ts: now - 28 * DAY });
  bindUser(db, { userId: 'u-li', code: getUser(db, 'u-zhang').invite_code });      // B ← A
  bindUser(db, { userId: 'u-wang', code: getUser(db, 'u-li').invite_code });        // C ← B ← A
  // 游客注册并绑定
  const bindGuest = (userId: string, inviterUserId: string) => {
    ensureUser(db, { userId, openid: "oMock_" + userId });
    bindUser(db, { userId, code: getUser(db, inviterUserId).invite_code });
    recordRegistration(db, { userId });
  };
  bindGuest('u-001', 'u-zhang');
  bindGuest('u-002', 'u-li');
  bindGuest('u-003', 'u-wang');
  bindGuest('u-004', 'u-zhang');
  bindGuest('u-005', 'u-zhang');

  // ---- 订单（一/二级佣金演示）----
  // B 邀请的游客 u-002 购买 → B 拿 7%（一级），A 拿 3%（二级）
  onOrderPaid(db, { orderNo: 'DEMO-1001', transactionId: 'TX1001', userId: 'u-002', orderType: 'base', goodsName: '故宫语音导览', scenicName: '故宫', paidFen: 1000, paidAt: now - 20 * DAY, benefitOpened: true, channelSettled: true });
  // A 直接邀请的游客 u-001 购买 → A 拿满 10%（无上级）
  onOrderPaid(db, { orderNo: 'DEMO-1002', transactionId: 'TX1002', userId: 'u-001', orderType: 'membership', goodsName: '全国景区终身 VIP', paidFen: 990, paidAt: now - 20 * DAY, benefitOpened: true, channelSettled: true });
  // C 邀请的游客 u-003 购买 → C 7%（一级），B 3%（二级），A 不参与
  onOrderPaid(db, { orderNo: 'DEMO-1003', transactionId: 'TX1003', userId: 'u-003', orderType: 'base', goodsName: '天坛语音导览', scenicName: '天坛', paidFen: 490, paidAt: now - 20 * DAY, benefitOpened: true, channelSettled: true });
  // 锁客期外（绑定 91 天前 + 90 天锁客期满）
  bindGuest('u-006', 'u-zhang');
  db.prepare('UPDATE bindings SET bound_at = ? WHERE user_id = ?').run(now - 91 * DAY, 'u-006');
  onOrderPaid(db, { orderNo: 'DEMO-1004', transactionId: 'TX1004', userId: 'u-006', orderType: 'base', goodsName: '锁客期外测试', paidFen: 1000, paidAt: now, benefitOpened: true, channelSettled: true });
  // 无邀请人
  ensureUser(db, { userId: 'u-nobody' });
  onOrderPaid(db, { orderNo: 'DEMO-1005', transactionId: 'TX1005', userId: 'u-nobody', orderType: 'base', goodsName: '无邀请人订单', paidFen: 1000, paidAt: now - 20 * DAY, benefitOpened: true, channelSettled: true });
  // 自购拒绝
  bindUser(db, { userId: 'u-self', code: getUser(db, 'u-zhang').invite_code });
  db.prepare('DELETE FROM bindings WHERE user_id = ?').run('u-self');
  bindUser(db, { userId: 'u-zhang', code: getUser(db, 'u-zhang').invite_code });
  // 待结算：等待期未满
  onOrderPaid(db, { orderNo: 'DEMO-1006', transactionId: 'TX1006', userId: 'u-004', orderType: 'base', goodsName: '等待期未满', scenicName: '故宫', paidFen: 2000, paidAt: now - 2 * DAY, benefitOpened: true, channelSettled: true });

  // ---- 售后（分账回退演示）----
  // DEMO-1002 的佣金已分账 → 全单退款 → 分账回退
  runSettlementScan(db, undefined, 'seed');
  const as1 = registerAfterSale(db, { orderNo: 'DEMO-1002', type: 'full', refundFen: 990, reason: '游客全单退款', registeredBy: '客服小刘' });
  completeAfterSale(db, as1.afterSale.id, 990, '客服小刘');
  markOrderFlag(db, 'DEMO-1001', 'listening_started');
  markOrderFlag(db, 'DEMO-1006', 'listening_started');

  console.log('—— 演示账号 ——');
  console.log('运营后台: admin/admin123（全部）  finance/finance123（财务）  operator/operator123（运营）');
  console.log(`导游张伟: 13800000001 / ${zhang.initialPassword}（登录后强制改密）`);
  console.log(`导游李婷: 13800000002 / ${li.initialPassword}`);
  console.log(`导游王强(暂停): 13800000003 / ${wang.initialPassword}`);
  console.log(`专属码: 张伟 ${zhang.code}  李婷 ${li.code}  王强 ${wang.code}`);
}

const isMain =
  process.argv[1] &&
  import.meta.url === new URL(`file:///${process.argv[1].replace(/\\/g, '/')}`).href;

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
