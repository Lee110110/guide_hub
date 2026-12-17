// 分账适配器：微信支付分账（profit sharing）mock / wechat 双模式。
// mock 约定（演示与验收用，控制符写在订单号里）：
//   订单号含 [ps-fail]  → 发起分账失败（CLOSED，fail_reason=ACCOUNT_ABNORMAL）
//   订单号含 [ps-unknown] → 分账结果不明（PROCESSING，查询不解决，人工重试）
//   订单号含 [rf]       → 分账回退失败（接收方账户异常，形成追缴）
// wechat 模式（开通后实现 TODO）：
//   添加/删除接收方   POST /v3/profitsharing/receivers/add|delete
//   发起分账         POST /v3/profitsharing/orders（transaction_id + out_order_no 幂等 + receivers[]）
//   查询分账结果     GET  /v3/profitsharing/orders/{out_order_no}
//   请求分账回退     POST /v3/profitsharing/return-orders
//   分账动态通知     webhook（验签 + AES-256-GCM 解密）
export interface ShareRequest {
  transactionId: string; // 微信支付订单号
  outOrderNo: string; // 商户分账单号（佣金单号，幂等键）
  openid: string; // PERSONAL_OPENID 接收方
  name: string; // 实名（实名校验）
  amountFen: number;
  description: string;
}

export interface ShareResult {
  state: 'FINISHED' | 'PROCESSING';
  receiverResult: 'SUCCESS' | 'PENDING' | 'CLOSED';
  failReason?: string;
  detailId: string;
}

export interface ReturnResult {
  success: boolean;
  failReason?: string;
  detailId: string;
}

// 一次性失败记录：[ps-fail] 只失败一次（模拟瞬时故障），人工重试后恢复——重试语义演示
const failedOnce = new Set<string>();

export const profitSharingAdapter = {
  /** 添加分账接收方（个人，PERSONAL_OPENID） */
  addReceiver(input: { appid: string; openid: string; name: string; relationType: string }): { ok: boolean; mode: 'mock' | 'wechat' } {
    if (process.env.PROFIT_SHARING_MODE === 'wechat') {
      // TODO(对接时实现)：POST /v3/profitsharing/receivers/add，name 需微信支付公钥 RSAES-OAEP 加密
      throw new Error('wechat 模式未实现：请先在 profitSharingAdapter 实现添加接收方');
    }
    return { ok: true, mode: 'mock' };
  },

  /** 删除分账接收方（终止合作回收 2 万额度） */
  deleteReceiver(input: { appid: string; openid: string }): { ok: boolean; mode: 'mock' | 'wechat' } {
    if (process.env.PROFIT_SHARING_MODE === 'wechat') {
      // TODO(对接时实现)：POST /v3/profitsharing/receivers/delete
      throw new Error('wechat 模式未实现：请先在 profitSharingAdapter 实现删除接收方');
    }
    return { ok: true, mode: 'mock' };
  },

  /** 发起分账（按订单；outOrderNo 幂等；amount 不得超过订单金额×最大分账比例——商户平台已配置为 10%） */
  requestShare(req: ShareRequest): ShareResult {
    if (process.env.PROFIT_SHARING_MODE === 'wechat') {
      // TODO(对接时实现)：POST /v3/profitsharing/orders
      //   { transaction_id, out_order_no, receivers: [{ type: 'PERSONAL_OPENID', account: openid,
      //     name: 加密(实名), amount, description }], unfreeze_unsplit: true }
      throw new Error('wechat 模式未实现：请先在 profitSharingAdapter 实现请求分账');
    }
    const detailId = `PSMOCK${Date.now()}${Math.floor(Math.random() * 1000)}`;
    if (req.outOrderNo.includes('[ps-fail]')) {
      if (!failedOnce.has(req.outOrderNo)) {
        failedOnce.add(req.outOrderNo);
        return { state: 'FINISHED', receiverResult: 'CLOSED', failReason: 'ACCOUNT_ABNORMAL', detailId };
      }
    }
    if (req.outOrderNo.includes('[ps-unknown]')) {
      return { state: 'PROCESSING', receiverResult: 'PENDING', detailId };
    }
    return { state: 'FINISHED', receiverResult: 'SUCCESS', detailId };
  },

  /** 查询分账结果（异步结果确认；wechat 模式按 outOrderNo 查询） */
  queryShare(outOrderNo: string, _transactionId: string): ShareResult {
    const detailId = `PSMOCKQ${Date.now()}`;
    if (outOrderNo.includes('[ps-unknown]')) {
      return { state: 'PROCESSING', receiverResult: 'PENDING', detailId };
    }
    return { state: 'FINISHED', receiverResult: 'SUCCESS', detailId };
  },

  /** 请求分账回退（已分账后退款；金额 ≤ 原分出金额） */
  requestReturn(input: {
    outOrderNo: string; // 原分账单号
    outReturnNo: string; // 回退单号（幂等）
    openid: string; // return_mchid 对应接收方账号
    amountFen: number;
    description: string;
  }): ReturnResult {
    if (process.env.PROFIT_SHARING_MODE === 'wechat') {
      // TODO(对接时实现)：POST /v3/profitsharing/return-orders
      throw new Error('wechat 模式未实现：请先在 profitSharingAdapter 实现分账回退');
    }
    const detailId = `RTMOCK${Date.now()}${Math.floor(Math.random() * 1000)}`;
    if (input.outOrderNo.includes('[rf]')) {
      return { success: false, failReason: 'ACCOUNT_ABNORMAL', detailId };
    }
    return { success: true, detailId };
  },
};
