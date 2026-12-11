// 种子数据：seedBase 供验收脚本复用（管理员 + 规则），full seed 生成可直接演示的数据。
// 用法：pnpm seed [--force]  (--force 删除现有库重建)
import fs from 'node:fs';
import path from 'node:path';
import { openDb, type DB } from './db.js';
import { config } from './config.js';
import { hashPassword } from './auth.js';
import { createGuide } from './domain/guides.js';
import { recordScan, bindUser, recordRegistration } from './domain/bindings.js';
import { bindGuideWechat } from './domain/guides.js';
import { onOrderPaid, markOrderFlag } from './domain/orders.js';
import { registerAfterSale, completeAfterSale } from './domain/afterSales.js';
import { applyWithdrawal, approveWithdrawal, payWithdrawal } from './domain/withdrawals.js';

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
  db.prepare(
    `INSERT INTO rule_versions (rate_bps, waiting_days, attribute_days, scope, channels, note, effective_from, created_by, created_at)
     VALUES (3000, 7, 90, '["base","membership"]', '[]', '默认规则：30%，7 天等待期，锁客期 90 天', ?, 'seed', ?)`
  ).run(Date.now() - 90 * DAY, Date.now());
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
  // 张伟预绑定收款微信（演示"已绑定"状态；李婷/王强留未绑定，演示绑定引导流程）
  bindGuideWechat(db, zhang.guide.id, { name: '张伟', mode: 'mock' });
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
     VALUES (4, 'active', 'terminated', '合作到期终止，保留提现权限清结历史', 'operator', ?)`
  ).run(now);

  // ---- 张伟的演示数据 ----
  const zCode = zhang.code;
  const scan = (visitor: string, daysAgo: number) =>
    recordScan(db, { code: zCode, visitorId: visitor, ts: now - daysAgo * DAY + 3600_000 });
  scan('v-001', 9);
  scan('v-001', 8); // 同访客重复扫码（访问 +1，不新增去重访客）
  scan('v-002', 6);
  scan('v-003', 3);
  scan('v-004', 0);
  scan('v-004', 0);

  const bind = (userId: string, visitorId: string) => {
    bindUser(db, { userId, visitorId });
    recordRegistration(db, { userId, visitorId });
  };
  bind('u-001', 'v-001');
  bind('u-002', 'v-002');
  bind('u-003', 'v-003');
  bind('u-004', 'v-004');
  bind('u-005', 'v-001'); // 后续注册的老用户（扫码来源相同导游）

  // 已结算订单（20 天前支付，权益已开通、渠道已结算，等待期已过）
  onOrderPaid(db, { orderNo: 'DEMO-1001', userId: 'u-001', orderType: 'base', goodsName: '故宫语音导览', scenicName: '故宫', paidFen: 1000, paidAt: now - 20 * DAY, benefitOpened: true, channelSettled: true });
  onOrderPaid(db, { orderNo: 'DEMO-1002', userId: 'u-002', orderType: 'membership', goodsName: '全国景区终身 VIP', paidFen: 990, paidAt: now - 20 * DAY, benefitOpened: true, channelSettled: true });
  onOrderPaid(db, { orderNo: 'DEMO-1003', userId: 'u-003', orderType: 'base', goodsName: '天坛语音导览（优惠券后实付 4.90）', scenicName: '天坛', paidFen: 490, paidAt: now - 20 * DAY, benefitOpened: true, channelSettled: true });
  onOrderPaid(db, { orderNo: 'DEMO-1004', userId: 'u-004', orderType: 'membership', goodsName: '全国景区终身 VIP', paidFen: 990, paidAt: now - 20 * DAY, benefitOpened: true, channelSettled: true });

  // 提现一次（成功打款 10.41 元）
  applyWithdrawal(db, zhang.guide.id, '首次提现');
  const wd = db.prepare('SELECT * FROM withdrawals WHERE guide_id = ?').get(zhang.guide.id) as any;
  approveWithdrawal(db, wd.id, 'finance');
  payWithdrawal(db, wd.id, 'finance');

  // 待结算：等待期未满（2 天前支付）
  onOrderPaid(db, { orderNo: 'DEMO-1005', userId: 'u-005', orderType: 'base', goodsName: '故宫语音导览', scenicName: '故宫', paidFen: 2000, paidAt: now - 2 * DAY, benefitOpened: true, channelSettled: true });
  // 待结算：等待期满但渠道未结算（A06 场景）
  onOrderPaid(db, { orderNo: 'DEMO-1006', userId: 'u-001', orderType: 'base', goodsName: '天坛语音导览', scenicName: '天坛', paidFen: 2000, paidAt: now - 10 * DAY, benefitOpened: true, channelSettled: false });

  // 售后：DEMO-1002 会员全单退款（佣金已打款 → 形成待抵扣，A08 演示）
  const as1 = registerAfterSale(db, { orderNo: 'DEMO-1002', type: 'full', refundFen: 990, reason: '游客全单退款', registeredBy: '客服小刘' });
  completeAfterSale(db, as1.afterSale.id, 990, '客服小刘');
  markOrderFlag(db, 'DEMO-1001', 'listening_started');
  markOrderFlag(db, 'DEMO-1005', 'listening_started');

  // 售后处理中：DEMO-1006 渠道未结算且被登记售后 → 冻结
  registerAfterSale(db, { orderNo: 'DEMO-1006', type: 'partial', refundFen: 1000, reason: '游客申请部分退款（金额待核实）', registeredBy: '客服小刘' });

  // ---- 李婷的演示数据 ----
  recordScan(db, { code: li.code, visitorId: 'v-101', ts: now - 3600_000 });
  recordScan(db, { code: li.code, visitorId: 'v-102', ts: now - 7200_000 });
  bindUser(db, { userId: 'u-101', visitorId: 'v-101' });
  recordRegistration(db, { userId: 'u-101', visitorId: 'v-101' });
  onOrderPaid(db, { orderNo: 'DEMO-2001', userId: 'u-101', orderType: 'base', goodsName: '颐和园语音导览', scenicName: '颐和园', paidFen: 1000, paidAt: now - 20 * DAY, benefitOpened: true, channelSettled: true });

  // ---- 问题反馈示例 ----
  db.prepare(
    `INSERT INTO feedbacks (guide_id, category, content, order_no, status, created_at)
     VALUES (?, 'commission', '订单 DEMO-1002 的佣金怎么显示待抵扣了？', 'DEMO-1002', 'open', ?)`
  ).run(zhang.guide.id, now - 1800_000);
  db.prepare(
    `INSERT INTO feedbacks (guide_id, category, content, status, reply, created_at, resolved_at)
     VALUES (?, 'withdrawal', '上次提现什么时候到账？', 'resolved', '已到账，可在提现记录查看打款凭据。', ?, ?)`
  ).run(zhang.guide.id, now - 3 * DAY, now - 2 * DAY);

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
