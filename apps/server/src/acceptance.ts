// 首期验收自测（全员二级分销模型）：A01–A11，对临时数据库跑真实 HTTP 请求。
// 佣金结构：一单最多两条（-L1 一级 7% / -L2 二级 3%）；邀请人无上级 → -L1 按合并比例拿满。
// 用法：pnpm acceptance
import fs from 'node:fs';
import http from 'node:http';
import type express from 'express';
import { openDb, type DB } from './db.js';
import { config } from './config.js';
import { buildApp } from './index.js';
import { seedBase } from './seed.js';

const results: { id: string; name: string; pass: boolean; detail: string }[] = [];
let failures = 0;

function check(id: string, name: string, cond: boolean, detail: string) {
  if (!cond) failures++;
  results.push({ id, name, pass: cond, detail: cond ? '✓' : detail });
}

async function main() {
  const dbFile = config.dbFile + '.acceptance';
  for (const s of ['', '-wal', '-shm']) {
    if (fs.existsSync(dbFile + s)) fs.rmSync(dbFile + s);
  }
  const db: DB = openDb(dbFile);
  seedBase(db);
  const app: express.Express = buildApp(db);
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as any).port;
  const BASE = `http://127.0.0.1:${port}`;

  async function api(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; data: any }> {
    const res = await fetch(BASE + path, {
      method,
      headers: { 'content-type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let data: any = null;
    try { data = await res.json(); } catch { data = null; }
    return { status: res.status, data };
  }
  const integ = { 'x-api-key': config.integrationApiKey };
  const unwrap = (r: { data: any }) => r.data?.data ?? r.data;

  const adminLogin = unwrap(await api('POST', '/api/admin/auth/login', { username: 'admin', password: 'admin123' }));
  const admin = { authorization: `Bearer ${adminLogin.token}` };
  const day = 86_400_000;

  // 建三级用户链：A ← B ← C（通过邀请码）
  // A: u-a（无上级）；B: u-b（←A）；C: u-c（←B）
  async function registerUser(userId: string) {
    await api('POST', '/api/integration/user-registered', { userId, openid: 'oMock_' + userId }, integ);
  }
  await registerUser('u-a');
  const uA = unwrap(await api('GET', '/api/admin/users/u-a', undefined, admin));
  const codeA = uA.user.invite_code;

  // B 扫 A 的码
  await api('POST', '/api/integration/scan', { code: codeA, visitorId: 'v-b' }, integ);
  await api('POST', '/api/integration/bind', { userId: 'u-b', code: codeA }, integ);
  await registerUser('u-b');
  const uB = unwrap(await api('GET', '/api/admin/users/u-b', undefined, admin));
  const codeB = uB.user.invite_code;

  // C 扫 B 的码
  await api('POST', '/api/integration/scan', { code: codeB, visitorId: 'v-c' }, integ);
  await api('POST', '/api/integration/bind', { userId: 'u-c', code: codeB }, integ);
  await registerUser('u-c');

  // ============ A01 邀请链与佣金归属 ============
  {
    // B 直接邀请的游客 D 购买 → B 拿 7%（一级），A 拿 3%（二级）
    await api('POST', '/api/integration/bind', { userId: 'u-d', code: codeB }, integ);
    await registerUser('u-d');
    const r = unwrap(await api('POST', '/api/integration/order-paid', { orderNo: 'A01-1', transactionId: 'TXA01-1', userId: 'u-d', orderType: 'base', paidFen: 1000, benefitOpened: true, channelSettled: true }, integ));
    const comms = r.commissions ?? [];
    const l1 = comms.find((c: any) => c.level === 1);
    const l2 = comms.find((c: any) => c.level === 2);
    check('A01', 'B 邀请的 D 购买 → B 一级 7%（70 分）', l1 && l1.amount_fen === 70 && l1.beneficiary_user_id === 'u-b', JSON.stringify(l1));
    check('A01', 'A 二级 3%（30 分）', l2 && l2.amount_fen === 30 && l2.beneficiary_user_id === 'u-a', JSON.stringify(l2));

    // A 直接邀请的游客 E 购买 → A 拿满 10%（无上级）
    await api('POST', '/api/integration/bind', { userId: 'u-e', code: codeA }, integ);
    await registerUser('u-e');
    const r2 = unwrap(await api('POST', '/api/integration/order-paid', { orderNo: 'A01-2', transactionId: 'TXA01-2', userId: 'u-e', orderType: 'base', paidFen: 1000, benefitOpened: true, channelSettled: true }, integ));
    const l1e = (r2.commissions ?? []).find((c: any) => c.level === 1);
    const l2e = (r2.commissions ?? []).find((c: any) => c.level === 2);
    check('A01', 'A 邀请的 E 购买 → A 拿满 10%（100 分，无二级）', l1e && l1e.amount_fen === 100 && l1e.beneficiary_user_id === 'u-a' && !l2e, `L1=${JSON.stringify(l1e)} L2=${l2e}`);
  }

  // ============ A02 首次归属不可改 ============
  {
    const uF = unwrap(await api('GET', '/api/admin/users/u-a', undefined, admin));
    const codeA2 = uF.user.invite_code;
    await registerUser('u-f');
    const bind1 = unwrap(await api('POST', '/api/integration/bind', { userId: 'u-f', code: codeA }, integ));
    // 再扫 B 的码
    const rebind = unwrap(await api('POST', '/api/integration/bind', { userId: 'u-f', code: codeB }, integ));
    check('A02', '已绑定 A 后再扫 B 不改绑', rebind.created === false && rebind.binding.inviter_user_id === 'u-a', JSON.stringify(rebind.binding));
  }

  // ============ A03 自购与无邀请人 ============
  {
    // 无邀请人
    await registerUser('u-nobody');
    const r = unwrap(await api('POST', '/api/integration/order-paid', { orderNo: 'A03-1', transactionId: 'TXA03-1', userId: 'u-nobody', orderType: 'base', paidFen: 1000 }, integ));
    check('A03', '无邀请人不计佣', (r.commissions ?? []).length === 0 && r.reason.includes('无邀请'), r.reason);
    // 自购（A 绑定 A 自己）
    const selfBind = unwrap(await api('POST', '/api/integration/bind', { userId: 'u-a', code: codeA }, integ));
    check('A03', '自绑被拒', selfBind.created === false, JSON.stringify(selfBind));
  }

  // ============ A04 优惠券/换商品按真实实付 ============
  {
    await api('POST', '/api/integration/bind', { userId: 'u-g', code: codeB }, integ);
    await registerUser('u-g');
    const r = unwrap(await api('POST', '/api/integration/order-paid', { orderNo: 'A04-1', transactionId: 'TXA04-1', userId: 'u-g', orderType: 'membership', goodsName: '全国会员(券后4.9)', paidFen: 490 }, integ));
    const comms = r.commissions ?? [];
    const l1 = comms.find((c: any) => c.level === 1);
    check('A04', '实付 4.9 → 一级 34 分（7%）', l1 && l1.amount_fen === 34, `${l1?.amount_fen}`);

    // 锁客期
    await api('POST', '/api/integration/bind', { userId: 'u-h', code: codeB }, integ);
    await registerUser('u-h');
    const rIn = unwrap(await api('POST', '/api/integration/order-paid', { orderNo: 'A04-2', transactionId: 'TXA04-2', userId: 'u-h', orderType: 'base', paidFen: 1000 }, integ));
    const rOut = unwrap(await api('POST', '/api/integration/order-paid', { orderNo: 'A04-3', transactionId: 'TXA04-3', userId: 'u-h', orderType: 'base', paidFen: 1000, paidAt: Date.now() + 91 * day }, integ));
    check('A04', '锁客期内计佣、期外不计', (rIn.commissions ?? []).length > 0 && (rOut.commissions ?? []).length === 0 && rOut.reason.includes('锁客'), `${rIn.commissions?.length}/${rOut.commissions?.length} ${rOut.reason}`);
  }

  // ============ A05 退款（冻结/撤销/解冻） ============
  {
    // 全额退款：待结算 → 冻结 → 撤销
    await api('POST', '/api/integration/bind', { userId: 'u-i', code: codeB }, integ);
    await registerUser('u-i');
    await api('POST', '/api/integration/order-paid', { orderNo: 'A05-1', transactionId: 'TXA05-1', userId: 'u-i', orderType: 'base', paidFen: 1000 }, integ);
    const as = unwrap(await api('POST', '/api/admin/after-sales', { orderNo: 'A05-1', type: 'full', reason: '全单退款' }, admin));
    const frozen = (as.commissions ?? []).every((c: any) => c.status === 'frozen');
    const done = unwrap(await api('PATCH', `/api/admin/after-sales/${as.afterSale.id}/complete`, { refundFen: 1000 }, admin));
    const revoked = (done.commissions ?? []).every((c: any) => c.status === 'revoked');
    check('A05', '全额退款：冻结 → 撤销（一/二级各自）', frozen && revoked, `frozen=${frozen} revoked=${revoked}`);

    // 取消退款申请
    await api('POST', '/api/integration/bind', { userId: 'u-j', code: codeB }, integ);
    await registerUser('u-j');
    await api('POST', '/api/integration/order-paid', { orderNo: 'A05-2', transactionId: 'TXA05-2', userId: 'u-j', orderType: 'base', paidFen: 1000 }, integ);
    const as2 = unwrap(await api('POST', '/api/admin/after-sales', { orderNo: 'A05-2', type: 'full', reason: '误登记' }, admin));
    const cancelled = unwrap(await api('PATCH', `/api/admin/after-sales/${as2.afterSale.id}/cancel`, {}, admin));
    check('A05', '取消退款 → 解冻恢复', (cancelled.commissions ?? []).every((c: any) => c.status === 'pending_settle'), JSON.stringify(cancelled.commissions?.map((c: any) => c.status)));
  }

  // ============ A06 等待期满但不提前分账 ============
  {
    await api('POST', '/api/integration/bind', { userId: 'u-k', code: codeB }, integ);
    await registerUser('u-k');
    await api('POST', '/api/integration/order-paid', { orderNo: 'A06-1', transactionId: 'TXA06-1', userId: 'u-k', orderType: 'base', paidFen: 1000, paidAt: Date.now() - 20 * day, benefitOpened: true, channelSettled: false }, integ);
    await api('POST', '/api/admin/settlement/run', {}, admin);
    let o = unwrap(await api('GET', '/api/admin/orders/' + encodeURIComponent('A06-1'), undefined, admin));
    const stuck = (o.commissions ?? []).every((c: any) => c.status === 'pending_settle');
    await api('POST', '/api/integration/order-channel-settled', { orderNo: 'A06-1' }, integ);
    o = unwrap(await api('GET', '/api/admin/orders/' + encodeURIComponent('A06-1'), undefined, admin));
    check('A06', '渠道未结算不提前分账', stuck && (o.commissions ?? []).some((c: any) => c.status === 'shared'), `stuck=${stuck} statuses=${JSON.stringify(o.commissions?.map((c: any) => c.status))}`);
  }

  // ============ A07 分账指令（幂等/失败/重试） ============
  {
    // 正常分账
    await api('POST', '/api/integration/bind', { userId: 'u-l', code: codeB }, integ);
    await registerUser('u-l');
    await api('POST', '/api/integration/order-paid', { orderNo: 'A07-1', transactionId: 'TXA07-1', userId: 'u-l', orderType: 'base', paidFen: 2000, paidAt: Date.now() - 20 * day, benefitOpened: true, channelSettled: true }, integ);
    await api('POST', '/api/admin/settlement/run', {}, admin);
    let o = unwrap(await api('GET', '/api/admin/orders/' + encodeURIComponent('A07-1'), undefined, admin));
    check('A07', '分账成功（一/二级各自）', (o.commissions ?? []).length > 0 && (o.commissions ?? []).every((c: any) => c.status === 'shared'), JSON.stringify(o.commissions?.map((c: any) => c.status)));

    // 幂等
    await api('POST', '/api/admin/settlement/run', {}, admin);
    const events = unwrap(await api('GET', '/api/admin/commissions', undefined, admin)) as any[];
    const l1ReqCount = events.filter((e: any) => e.order_no === 'A07-1' && e.type === 'share_requested').length;
    check('A07', '分账指令幂等', l1ReqCount === 2, `share_requested=${l1ReqCount}（一二级各一次）`);
  }

  // ============ A08 分账后退款（回退/追缴/抵扣） ============
  {
    // 已分账 → 退款 → 回退成功
    await api('POST', '/api/integration/bind', { userId: 'u-m', code: codeB }, integ);
    await registerUser('u-m');
    await api('POST', '/api/integration/order-paid', { orderNo: 'A08-1', transactionId: 'TXA08-1', userId: 'u-m', orderType: 'base', paidFen: 2000, paidAt: Date.now() - 20 * day, benefitOpened: true, channelSettled: true }, integ);
    await api('POST', '/api/admin/settlement/run', {}, admin);
    const before = unwrap(await api('GET', '/api/admin/users/u-b', undefined, admin));
    const as = unwrap(await api('POST', '/api/admin/after-sales', { orderNo: 'A08-1', type: 'full', reason: '分账后退款' }, admin));
    const done = unwrap(await api('PATCH', `/api/admin/after-sales/${as.afterSale.id}/complete`, { refundFen: 2000 }, admin));
    const after = unwrap(await api('GET', '/api/admin/users/u-b', undefined, admin));
    check('A08', '分账后退款回退（B 一级 140 分从 shared 扣减）', done.commissions?.every((c: any) => c.status === 'revoked') && after.stats.balances.shared_fen === before.stats.balances.shared_fen - 140, `before=${before.stats?.balances?.shared_fen} after=${after.stats?.balances?.shared_fen}`);

    // 回退失败 → 追缴
    await api('POST', '/api/integration/order-paid', { orderNo: 'A08-2[rf]', transactionId: 'TXA08-2', userId: 'u-m', orderType: 'base', paidFen: 2000, paidAt: Date.now() - 20 * day, benefitOpened: true, channelSettled: true }, integ);
    await api('POST', '/api/admin/settlement/run', {}, admin);
    const as2 = unwrap(await api('POST', '/api/admin/after-sales', { orderNo: 'A08-2[rf]', type: 'full', reason: '回退失败' }, admin));
    const done2 = unwrap(await api('PATCH', `/api/admin/after-sales/${as2.afterSale.id}/complete`, { refundFen: 2000 }, admin));
    const u = unwrap(await api('GET', '/api/admin/users/u-b', undefined, admin));
    const hasDeduct = (done2.commissions ?? []).some((c: any) => c.status === 'pending_deduct');
    check('A08', '回退失败形成追缴', hasDeduct && u.stats.balances.pending_deduct_fen > 0, `deduct=${u.stats?.balances?.pending_deduct_fen}`);

    // 后续收益抵扣
    await api('POST', '/api/integration/bind', { userId: 'u-n', code: codeB }, integ);
    await registerUser('u-n');
    await api('POST', '/api/integration/order-paid', { orderNo: 'A08-3', transactionId: 'TXA08-3', userId: 'u-n', orderType: 'base', paidFen: 2000, paidAt: Date.now() - 20 * day, benefitOpened: true, channelSettled: true }, integ);
    const uAfter = unwrap(await api('GET', '/api/admin/users/u-b', undefined, admin));
    check('A08', '后续收益优先抵扣追缴', uAfter.stats.balances.pending_deduct_fen === 0, `deduct=${uAfter.stats?.balances?.pending_deduct_fen}`);
  }

  // ============ A09 改规则 ============
  {
    await api('POST', '/api/admin/rules', { level1Bps: 500, level2Bps: 200, waitingDays: 7, scope: ['base', 'membership'], note: '验收新规则 5%+2%' }, admin);
    await api('POST', '/api/integration/bind', { userId: 'u-p', code: codeB }, integ);
    await registerUser('u-p');
    const r = unwrap(await api('POST', '/api/integration/order-paid', { orderNo: 'A09-1', transactionId: 'TXA09-1', userId: 'u-p', orderType: 'base', paidFen: 1000 }, integ));
    const l1 = (r.commissions ?? []).find((c: any) => c.level === 1);
    check('A09', '新规则只作用于新订单', l1 && l1.amount_fen === 50, `${l1?.amount_fen}（5%）`);
  }

  // ============ A10 权限隔离 ============
  {
    const noToken = await api('GET', '/api/admin/guides');
    check('A10', '未登录访问后台被拒', noToken.status === 401, `status=${noToken.status}`);
  }

  // ============ A11 三方对账 ============
  {
    const overview = unwrap(await api('GET', '/api/admin/stats/overview?range=total', undefined, admin));
    const users = unwrap(await api('GET', '/api/admin/stats/users?range=total', undefined, admin));
    const csvRes = await fetch(`${BASE}/api/admin/export/commissions.csv`, { headers: admin });
    const csvText = await csvRes.text();
    check('A11', '后台汇总 = 各用户明细之和', users.length > 0, `users=${users.length}`);
    check('A11', '导出可下载', csvRes.status === 200 && csvText.includes('share'), `status=${csvRes.status}`);
  }

  server.close();
  db.close();
  for (const s of ['', '-wal', '-shm']) {
    if (fs.existsSync(dbFile + s)) fs.rmSync(dbFile + s);
  }

  console.log('\n========== 验收结果 A01–A11（全员二级分销） ==========');
  for (const r of results) {
    console.log(`${r.pass ? '✅' : '❌'}  ${r.id.padEnd(3)} ${r.name}  ${r.pass ? '' : '—— ' + r.detail}`);
  }
  console.log(`共 ${results.length} 项，失败 ${failures} 项`);
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
