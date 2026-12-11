// 首期验收自测：A01–A11 全部场景，对临时数据库跑真实 HTTP 请求。
// 用法：pnpm acceptence | pnpm --filter @guide-hub/server acceptance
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

  async function api(
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {}
  ): Promise<{ status: number; data: any }> {
    const res = await fetch(BASE + path, {
      method,
      headers: { 'content-type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let data: any = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    return { status: res.status, data };
  }
  const integ = { 'x-api-key': config.integrationApiKey };
  const unwrap = (r: { data: any }) => r.data?.data ?? r.data;

  const adminLogin = unwrap(await api('POST', '/api/admin/auth/login', { username: 'admin', password: 'admin123' }));
  const admin = { authorization: `Bearer ${adminLogin.token}` };

  const day = 86_400_000;

  // 建导游 A / B
  const gA = unwrap(
    await api('POST', '/api/admin/guides', { displayName: '导游A', phone: '13900000001', scenicAreas: ['故宫'], operatorName: '验收', platformUserId: 'u-guide-a' }, admin)
  );
  const gB = unwrap(
    await api('POST', '/api/admin/guides', { displayName: '导游B', phone: '13900000002', scenicAreas: ['天坛'], operatorName: '验收' }, admin)
  );

  // ============ A01 新游客扫码、退出重进、注册后自行搜索购买 ============
  {
    await api('POST', '/api/integration/scan', { code: gA.code, visitorId: 'v-a01' }, integ);
    await api('POST', '/api/integration/scan', { code: gA.code, visitorId: 'v-a01' }, integ); // 退出重进
    const bind = unwrap(await api('POST', '/api/integration/bind', { userId: 'u-a01', visitorId: 'v-a01' }, integ));
    const order = unwrap(
      await api('POST', '/api/integration/order-paid', { orderNo: 'A01-1', userId: 'u-a01', orderType: 'base', goodsName: '故宫导览', paidFen: 1000, benefitOpened: true, channelSettled: true }, integ)
    );
    const dup = unwrap(
      await api('POST', '/api/integration/order-paid', { orderNo: 'A01-1', userId: 'u-a01', orderType: 'base', paidFen: 1000, benefitOpened: true, channelSettled: true }, integ)
    );
    check('A01', '来源与佣金正确', bind.created === true && bind.binding.guide_id === gA.guide.id && order.commission?.amount_fen === 300 && order.commission?.status === 'pending_settle', `bind=${JSON.stringify(bind)} order=${JSON.stringify(order.commission)}`);
    check('A01', '订单重复上报幂等', dup.commission.id === order.commission.id, `dup=${dup.commission?.id} first=${order.commission?.id}`);
    // 注册事件：独立指标、归属正确、幂等
    const reg1 = unwrap(await api('POST', '/api/integration/user-registered', { userId: 'u-a01', visitorId: 'v-a01' }, integ));
    const reg2 = unwrap(await api('POST', '/api/integration/user-registered', { userId: 'u-a01', visitorId: 'v-a01' }, integ));
    const stats = unwrap(await api('GET', `/api/admin/guides/${gA.guide.id}/stats?range=total`, undefined, admin));
    check('A01', '注册事件归属正确且幂等', reg1.attributed === true && reg1.guideId === gA.guide.id && reg2.duplicate === true && stats.registrations === 1, JSON.stringify({ reg1, reg2, registrations: stats.registrations }));
  }

  // ============ A02 先扫甲再扫乙、已绑定后再扫码 ============
  {
    await api('POST', '/api/integration/scan', { code: gA.code, visitorId: 'v-a02' }, integ);
    await api('POST', '/api/integration/scan', { code: gB.code, visitorId: 'v-a02' }, integ);
    const bind = unwrap(await api('POST', '/api/integration/bind', { userId: 'u-a02', visitorId: 'v-a02' }, integ));
    const b1 = bind.binding.guide_id;
    const rescan = unwrap(await api('POST', '/api/integration/bind', { userId: 'u-a02', visitorId: 'v-a02' }, integ));
    const q = unwrap(await api('GET', '/api/admin/attribution?userId=u-a02', undefined, admin));
    const kept = q.attempts.some((a: any) => a.result === 'kept_existing');
    check('A02', '按首次归属处理', bind.created === true && b1 === gA.guide.id && rescan.binding.guide_id === gA.guide.id && kept, `first=${b1} expected=${gA.guide.id} rescan=${rescan.binding?.guide_id}`);
  }

  // ============ A03 老用户和导游本人购买不误计佣 ============
  {
    const oldUser = unwrap(await api('POST', '/api/integration/order-paid', { orderNo: 'A03-1', userId: 'u-never-bound', orderType: 'base', paidFen: 1000 }, integ));
    check('A03', '未绑定老用户购买不计佣', oldUser.commission === null && oldUser.reason.includes('无归属'), JSON.stringify(oldUser.reason));
    // 导游A 本人购买：先绑定其平台账号，再购买
    await api('POST', '/api/integration/scan', { code: gA.code, visitorId: 'v-a03' }, integ);
    await api('POST', '/api/integration/bind', { userId: 'u-guide-a', visitorId: 'v-a03' }, integ);
    const selfBuy = unwrap(await api('POST', '/api/integration/order-paid', { orderNo: 'A03-2', userId: 'u-guide-a', orderType: 'membership', paidFen: 990 }, integ));
    check('A03', '导游本人购买不计佣金', selfBuy.commission === null && selfBuy.reason.includes('本人'), JSON.stringify(selfBuy.reason));
  }

  // ============ A04 换景区、购买会员、使用优惠后按真实实付计算 ============
  {
    const r1 = unwrap(await api('POST', '/api/integration/order-paid', { orderNo: 'A04-1', userId: 'u-a01', orderType: 'membership', goodsName: '全国会员(券后4.9)', paidFen: 490 }, integ));
    const r2 = unwrap(await api('POST', '/api/integration/order-paid', { orderNo: 'A04-2', userId: 'u-a01', orderType: 'base', goodsName: '天坛导览(换景区)', scenicName: '天坛', paidFen: 1000 }, integ));
    check('A04', '实付 4.9 → 佣金 1.47', r1.commission.amount_fen === 147, `${r1.commission?.amount_fen}`);
    check('A04', '换景区购买仍归属并计佣', r2.commission.amount_fen === 300 && r2.snapshot.guide_id === gA.guide.id, JSON.stringify(r2.commission));

    // 锁客期：默认规则 90 天，绑定后窗口内订单（首购+复购）计佣，期外订单不计佣
    await api('POST', '/api/integration/scan', { code: gA.code, visitorId: 'v-a04x' }, integ);
    await api('POST', '/api/integration/bind', { userId: 'u-a04x', visitorId: 'v-a04x' }, integ);
    const rIn = unwrap(await api('POST', '/api/integration/order-paid', { orderNo: 'A04-3', userId: 'u-a04x', orderType: 'base', paidFen: 1000 }, integ));
    const rOut = unwrap(await api('POST', '/api/integration/order-paid', { orderNo: 'A04-4', userId: 'u-a04x', orderType: 'base', paidFen: 1000, paidAt: Date.now() + 91 * day }, integ));
    check(
      'A04',
      '锁客期内订单计佣、期外订单不计佣',
      rIn.commission.amount_fen === 300 &&
        rOut.commission === null &&
        (rOut.reason || '').includes('归属已过期') &&
        rOut.snapshot.guide_id === gA.guide.id,
      `in=${rIn.commission?.amount_fen} out=${JSON.stringify(rOut.reason)}`
    );
  }

  // ============ A05 全额及部分退款、售后取消，冻结和扣回正确 ============
  {
    // 全额退款：待结算 → 冻结 → 撤销
    await api('POST', '/api/integration/scan', { code: gA.code, visitorId: 'v-a05a' }, integ);
    await api('POST', '/api/integration/bind', { userId: 'u-a05a', visitorId: 'v-a05a' }, integ);
    await api('POST', '/api/integration/order-paid', { orderNo: 'A05-1', userId: 'u-a05a', orderType: 'base', paidFen: 1000 }, integ);
    const as1 = unwrap(await api('POST', '/api/admin/after-sales', { orderNo: 'A05-1', type: 'full', reason: '全单退款' }, admin));
    const frozen = as1.commission.status === 'frozen';
    const done1 = unwrap(await api('PATCH', `/api/admin/after-sales/${as1.afterSale.id}/complete`, { refundFen: 1000 }, admin));
    const o1 = unwrap(await api('GET', '/api/admin/orders/A05-1', undefined, admin));
    check('A05', '全额退款：待结算→冻结→撤销', frozen && done1.commission.status === 'revoked' && o1.order.valid_deal === 0, JSON.stringify(done1.commission));
    // 部分退款（已结算未占用）：从可提现扣回
    await api('POST', '/api/integration/scan', { code: gA.code, visitorId: 'v-a05b' }, integ);
    await api('POST', '/api/integration/bind', { userId: 'u-a05b', visitorId: 'v-a05b' }, integ);
    const r = unwrap(await api('POST', '/api/integration/order-paid', { orderNo: 'A05-2', userId: 'u-a05b', orderType: 'base', paidFen: 1000, paidAt: Date.now() - 20 * day, benefitOpened: true, channelSettled: true }, integ));
    const before = unwrap(await api('GET', `/api/admin/guides/${gA.guide.id}`, undefined, admin));
    const wBefore = before.balances.withdrawable_fen;
    const as2 = unwrap(await api('POST', '/api/admin/after-sales', { orderNo: 'A05-2', type: 'partial', reason: '部分退款' }, admin));
    const done2 = unwrap(await api('PATCH', `/api/admin/after-sales/${as2.afterSale.id}/complete`, { refundFen: 300 }, admin));
    const after = unwrap(await api('GET', `/api/admin/guides/${gA.guide.id}`, undefined, admin));
    check('A05', '部分退款：整单佣金撤销并从可提现扣回', r.commission.status === 'settled' && as2.commission.status === 'frozen' && done2.commission.status === 'revoked' && after.balances.withdrawable_fen === wBefore - 300, `before=${wBefore} after=${after.balances.withdrawable_fen}`);
    // 售后取消：解冻恢复
    await api('POST', '/api/integration/scan', { code: gA.code, visitorId: 'v-a05c' }, integ);
    await api('POST', '/api/integration/bind', { userId: 'u-a05c', visitorId: 'v-a05c' }, integ);
    await api('POST', '/api/integration/order-paid', { orderNo: 'A05-3', userId: 'u-a05c', orderType: 'base', paidFen: 1000 }, integ);
    const as3 = unwrap(await api('POST', '/api/admin/after-sales', { orderNo: 'A05-3', type: 'full', reason: '误登记' }, admin));
    const cancelled = unwrap(await api('PATCH', `/api/admin/after-sales/${as3.afterSale.id}/cancel`, {}, admin));
    const o3 = unwrap(await api('GET', '/api/admin/orders/A05-3', undefined, admin));
    check('A05', '取消退款申请后经校验解冻', cancelled.commission.status === 'pending_settle' && o3.order.valid_deal === 1, JSON.stringify(cancelled.commission));
  }

  // ============ A06 等待期满但售后或渠道未结算时，不提前释放 ============
  {
    await api('POST', '/api/integration/scan', { code: gA.code, visitorId: 'v-a06' }, integ);
    await api('POST', '/api/integration/bind', { userId: 'u-a06', visitorId: 'v-a06' }, integ);
    await api('POST', '/api/integration/order-paid', { orderNo: 'A06-1', userId: 'u-a06', orderType: 'base', paidFen: 1000, paidAt: Date.now() - 20 * day, benefitOpened: true, channelSettled: false }, integ);
    const run1 = unwrap(await api('POST', '/api/admin/settlement/run', {}, admin));
    let o = unwrap(await api('GET', '/api/admin/orders/A06-1', undefined, admin));
    const stuck = o.commission.status === 'pending_settle';
    await api('POST', '/api/integration/order-channel-settled', { orderNo: 'A06-1' }, integ);
    o = unwrap(await api('GET', '/api/admin/orders/A06-1', undefined, admin));
    check('A06', '渠道未结算不释放，结算后转入可提现', stuck && o.commission.status === 'settled' && run1.settled >= 0, `before=${stuck} after=${o.commission?.status}`);
    // 售后处理中同样不结算
    await api('POST', '/api/integration/scan', { code: gA.code, visitorId: 'v-a06b' }, integ);
    await api('POST', '/api/integration/bind', { userId: 'u-a06b', visitorId: 'v-a06b' }, integ);
    await api('POST', '/api/integration/order-paid', { orderNo: 'A06-2', userId: 'u-a06b', orderType: 'base', paidFen: 1000, paidAt: Date.now() - 20 * day, benefitOpened: true, channelSettled: true }, integ);
    const as = unwrap(await api('POST', '/api/admin/after-sales', { orderNo: 'A06-2', type: 'full', reason: '售后处理中' }, admin));
    await api('POST', '/api/admin/settlement/run', {}, admin);
    const o2 = unwrap(await api('GET', '/api/admin/orders/A06-2', undefined, admin));
    check('A06', '处理中售后不提前结算', as.commission.status === 'frozen' && o2.commission.status === 'frozen', JSON.stringify(o2.commission));
  }

  // ============ A07 提现重复提交、打款超时、重复回调、明确失败 ============
  {
    // 用导游B构造独立资金环境：两单已结算，佣金 600×2 = 1200（满足 10 元门槛）
    await api('POST', '/api/integration/scan', { code: gB.code, visitorId: 'v-a07' }, integ);
    await api('POST', '/api/integration/bind', { userId: 'u-a07', visitorId: 'v-a07' }, integ);
    await api('POST', '/api/integration/order-paid', { orderNo: 'A07-1', userId: 'u-a07', orderType: 'base', paidFen: 2000, paidAt: Date.now() - 20 * day, benefitOpened: true, channelSettled: true }, integ);
    await api('POST', '/api/integration/order-paid', { orderNo: 'A07-2', userId: 'u-a07', orderType: 'base', paidFen: 2000, paidAt: Date.now() - 20 * day, benefitOpened: true, channelSettled: true }, integ);
    const gBLogin = unwrap(await api('POST', '/api/guide/auth/login', { username: '13900000002', password: gB.initialPassword }));
    const gBh = { authorization: `Bearer ${gBLogin.token}` };
    // 收款身份闸门：未绑定收款微信 → 拒绝提现；绑定（mock 模式）后放行
    const noWechat = await api('POST', '/api/guide/me/withdrawals', {}, gBh);
    const noWechatMsg = String(noWechat.data?.message ?? '');
    await api('POST', '/api/guide/me/wechat', { name: '导游B' }, gBh);
    const w1 = unwrap(await api('POST', '/api/guide/me/withdrawals', { note: '[unknown-fail]' }, gBh));
    check('A07', '未绑定收款微信拦截提现，绑定后放行', noWechat.status === 400 && noWechatMsg.includes('收款微信') && w1.status === 'reviewing', `status=${noWechat.status} msg=${noWechatMsg}`);
    const dupApply = await api('POST', '/api/guide/me/withdrawals', {}, gBh);
    check('A07', '重复提交被阻止', w1.status === 'reviewing' && dupApply.status === 400, `${w1.status}/${dupApply.status}`);
    await api('POST', `/api/admin/withdrawals/${w1.id}/approve`, {}, admin);
    const paid1 = unwrap(await api('POST', `/api/admin/withdrawals/${w1.id}/pay`, {}, admin));
    const q1 = unwrap(await api('POST', `/api/admin/withdrawals/${w1.id}/query`, {}, admin));
    const q2 = unwrap(await api('POST', `/api/admin/withdrawals/${w1.id}/query`, {}, admin));
    const walletAfterFail = unwrap(await api('GET', '/api/guide/me/wallet', undefined, gBh));
    check(
      'A07',
      '结果不明不自动退回；查询确认失败后释放一次',
      paid1.status === 'unknown' && q1.status === 'unknown' && q2.status === 'failed' && walletAfterFail.balances.withdrawableFen === 1200 && walletAfterFail.balances.occupiedFen === 0,
      JSON.stringify({ paid1: paid1.status, q1: q1.status, q2: q2.status, wallet: walletAfterFail.balances })
    );
    const w2 = unwrap(await api('POST', '/api/guide/me/withdrawals', { note: '[fail]' }, gBh));
    await api('POST', `/api/admin/withdrawals/${w2.id}/approve`, {}, admin);
    const pay2 = unwrap(await api('POST', `/api/admin/withdrawals/${w2.id}/pay`, {}, admin));
    const repay = await api('POST', `/api/admin/withdrawals/${w2.id}/pay`, {}, admin);
    const wallet2 = unwrap(await api('GET', '/api/guide/me/wallet', undefined, gBh));
    check('A07', '明确失败释放且禁止重复发款', pay2.status === 'failed' && repay.status === 400 && wallet2.balances.withdrawableFen === 1200, JSON.stringify({ pay2: pay2.status, repay: repay.status }));
    const w3 = unwrap(await api('POST', '/api/guide/me/withdrawals', { note: '正常打款' }, gBh));
    await api('POST', `/api/admin/withdrawals/${w3.id}/approve`, {}, admin);
    const pay3 = unwrap(await api('POST', `/api/admin/withdrawals/${w3.id}/pay`, {}, admin));
    const repay3 = await api('POST', `/api/admin/withdrawals/${w3.id}/pay`, {}, admin);
    const wallet3 = unwrap(await api('GET', '/api/guide/me/wallet', undefined, gBh));
    check('A07', '打款成功扣减、重复打款被拒', pay3.status === 'paid' && repay3.status === 400 && wallet3.balances.paidOutFen === 1200 && wallet3.balances.withdrawableFen === 0, JSON.stringify(wallet3.balances));
  }

  // ============ A08 提现后退款，后续收益抵扣正确 ============
  {
    // 导游B 已打款(1200, 其中 A07-1 佣金600)后全额退款 → 待抵扣 600
    const as = unwrap(await api('POST', '/api/admin/after-sales', { orderNo: 'A07-1', type: 'full', reason: '提现后退款' }, admin));
    const done = unwrap(await api('PATCH', `/api/admin/after-sales/${as.afterSale.id}/complete`, { refundFen: 2000 }, admin));
    const gBLogin = unwrap(await api('POST', '/api/guide/auth/login', { username: '13900000002', password: gB.initialPassword }));
    const bh = { authorization: `Bearer ${gBLogin.token}` };
    let w = unwrap(await api('GET', '/api/guide/me/wallet', undefined, bh));
    check('A08', '提现后退款形成待抵扣', done.commission.status === 'pending_deduct' && w.balances.pendingDeductFen === 600, JSON.stringify(w.balances));
    // 后续新收益佣金 600 → 优先抵扣，可提现为 0
    await api('POST', '/api/integration/scan', { code: gB.code, visitorId: 'v-a08' }, integ);
    await api('POST', '/api/integration/bind', { userId: 'u-a08', visitorId: 'v-a08' }, integ);
    await api('POST', '/api/integration/order-paid', { orderNo: 'A08-1', userId: 'u-a08', orderType: 'base', paidFen: 2000, paidAt: Date.now() - 20 * day, benefitOpened: true, channelSettled: true }, integ);
    w = unwrap(await api('GET', '/api/guide/me/wallet', undefined, bh));
    check('A08', '后续收益优先抵扣', w.balances.pendingDeductFen === 0 && w.balances.withdrawableFen === 0, JSON.stringify(w.balances));
  }

  // ============ A09 停用导游、改比例，历史账与归属不被覆盖 ============
  {
    await api('POST', '/api/admin/rules', { rateBps: 5000, waitingDays: 7, scope: ['base', 'membership'], note: '验收新规则 50%' }, admin);
    const r = unwrap(await api('POST', '/api/integration/order-paid', { orderNo: 'A09-1', userId: 'u-a01', orderType: 'base', paidFen: 1000 }, integ));
    const oldOrder = unwrap(await api('GET', '/api/admin/orders/A01-1', undefined, admin));
    check('A09', '新规则只作用于新订单，历史不覆盖', r.commission.amount_fen === 500 && oldOrder.commission.amount_fen === 300, `new=${r.commission?.amount_fen} old=${oldOrder.commission?.amount_fen}`);
    // 暂停新增推广：不新增计佣，历史与提现不受影响
    const gA2 = unwrap(await api('POST', `/api/admin/guides/${gA.guide.id}/status`, { to: 'paused', reason: '验收暂停' }, admin));
    const r2 = unwrap(await api('POST', '/api/integration/order-paid', { orderNo: 'A09-2', userId: 'u-a01', orderType: 'base', paidFen: 1000 }, integ));
    check('A09', '暂停后不新增计佣', gA2.guide.status === 'paused' && r2.commission === null && r2.reason.includes('暂停'), JSON.stringify(r2.reason));
    // 终止 + 关闭提现：归属不覆盖、新单不计佣、提现被拒
    const gC = unwrap(await api('POST', '/api/admin/guides', { displayName: '导游C', phone: '13900000003', scenicAreas: [], operatorName: '验收' }, admin));
    await api('POST', `/api/admin/guides/${gC.guide.id}/status`, { to: 'terminated', reason: '验收终止', allowWithdrawal: false }, admin);
    const attempt = await api('POST', '/api/guide/auth/login', { username: '13900000003', password: gC.initialPassword });
    const cLogin = unwrap(attempt);
    const ch = { authorization: `Bearer ${cLogin.token}` };
    const cApply = await api('POST', '/api/guide/me/withdrawals', {}, ch);
    check('A09', '终止导游禁止提现且历史保留', cApply.status === 400 && (db.prepare('SELECT COUNT(*) AS n FROM commissions WHERE guide_id = ?').get(gA.guide.id) as any).n >= 4, `apply=${cApply.status}`);
    // 导游专属规则：为导游 B 配 40% 专属规则 → B 的新单按 40%（优先于全局 50%）
    await api('POST', '/api/admin/rules', { rateBps: 4000, waitingDays: 7, scope: ['base', 'membership'], note: '专属规则 40%', guideId: gB.guide.id }, admin);
    const rB = unwrap(await api('POST', '/api/integration/order-paid', { orderNo: 'A09-3', userId: 'u-a07', orderType: 'base', paidFen: 1000 }, integ));
    check('A09', '导游专属规则优先于全局默认', rB.commission.amount_fen === 400, `B新单佣金=${rB.commission?.amount_fen}（期望 400，全局为 500）`);
  }

  // ============ A10 未授权访问工作台或其他导游记录被阻止 ============
  {
    const gALogin = unwrap(await api('POST', '/api/guide/auth/login', { username: '13900000001', password: gA.initialPassword }));
    const ah = { authorization: `Bearer ${gALogin.token}` };
    const adminAsGuide = await api('GET', '/api/admin/guides', undefined, ah);
    const noToken = await api('GET', '/api/admin/guides');
    const ownOrders = unwrap(await api('GET', '/api/guide/me/orders?range=total', undefined, ah));
    const hasOtherGuideOrder = ownOrders.some((o: any) => o.orderNo.startsWith('A07') || o.orderNo.startsWith('A08') || o.orderNo.startsWith('DEMO-2'));
    const walletA = unwrap(await api('GET', '/api/guide/me/wallet', undefined, ah));
    const adminSeesB = unwrap(await api('GET', `/api/admin/guides/${gB.guide.id}`, undefined, admin));
    check(
      'A10',
      '导游令牌隔离：不可访问后台、只见自己的数据',
      adminAsGuide.status === 401 && noToken.status === 401 && !hasOtherGuideOrder && walletA.balances !== undefined && adminSeesB.guide.guide_no === gB.guide.guide_no,
      `adminAsGuide=${adminAsGuide.status} noToken=${noToken.status} hasOther=${hasOtherGuideOrder}`
    );
  }

  // ============ A11 导游端、后台、导出及财务流水能够核对 ============
  {
    const overview = unwrap(await api('GET', '/api/admin/stats/overview?range=total', undefined, admin));
    const perGuide = unwrap(await api('GET', '/api/admin/stats/guides?range=total', undefined, admin));
    const sumPools: Record<string, number> = perGuide.reduce(
      (acc: any, g: any) => {
        for (const k of Object.keys(g.balances ?? {})) {
          if (k === 'guide_id' || k === 'updated_at') continue;
          acc[k] = (acc[k] ?? 0) + g.balances[k];
        }
        return acc;
      },
      {} as Record<string, number>
    );
    const bal = overview.balances;
    const poolsMatch = (['pending_settle_fen', 'withdrawable_fen', 'frozen_fen', 'pending_deduct_fen', 'occupied_fen', 'paid_out_fen', 'revoked_fen'] as const).every((k) => sumPools[k] === bal[k]);
    const paidWd = db.prepare("SELECT IFNULL(SUM(amount_fen),0) AS s FROM withdrawals WHERE status = 'paid'").get() as any;
    const activeWd = db.prepare("SELECT IFNULL(SUM(amount_fen),0) AS s FROM withdrawals WHERE status IN ('reviewing','transferring','unknown','on_hold')").get() as any;
    const deductRows = db.prepare("SELECT IFNULL(SUM(deduct_left_fen),0) AS s FROM commissions WHERE status = 'pending_deduct'").get() as any;
    const csvRes = await fetch(`${BASE}/api/admin/export/commissions.csv`, { headers: admin });
    const csvText = await csvRes.text();
    const invariants =
      paidWd.s === overview.balances.paid_out_fen &&
      activeWd.s === overview.balances.occupied_fen &&
      deductRows.s === overview.balances.pending_deduct_fen &&
      Object.values(sumPools).every((v: number) => v >= 0);
    check('A11', '后台汇总=导游明细；已打款=提现成功合计；占用=进行中申请合计', poolsMatch && invariants, JSON.stringify({ sumPools, bal, paidWd: paidWd.s, activeWd: activeWd.s, deductRows: deductRows.s }));
    check('A11', '导出可下载且含流水', csvRes.status === 200 && csvText.includes('created') && csvText.split('\n').length > 5, `status=${csvRes.status} lines=${csvText.split('\n').length}`);
  }

  server.close();
  db.close();
  for (const s of ['', '-wal', '-shm']) {
    const f = dbFile + s;
    if (fs.existsSync(f)) fs.rmSync(f);
  }

  console.log('\n========== 验收结果 A01–A11 ==========');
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
