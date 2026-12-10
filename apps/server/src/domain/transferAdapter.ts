// 打款适配器：首期目标为提现至微信零钱。
// 真实能力（自动转账、收款身份、限额、到账时效）需支付侧确认后，在 wechat 模式实现并替换 mock。
// mock 约定（用于演示与验收）：
//   申请备注含 [fail]           → 明确失败
//   申请备注含 [unknown]        → 发起后结果不明（需查询/人工核验，查询不解决）
//   申请备注含 [unknown-fail]    → 发起后结果不明，查询一次后明确失败
//   申请备注含 [unknown-success] → 发起后结果不明，查询一次后明确成功
export interface TransferResult {
  result: 'success' | 'fail' | 'unknown';
  detail: string;
}

export interface TransferAdapter {
  pay(paymentNo: string, amountFen: number, payeeIdentity: string, hint: string): TransferResult;
  query(paymentNo: string, hint: string, queriedBefore: boolean): TransferResult;
}

export const mockAdapter: TransferAdapter = {
  pay(_paymentNo, _amountFen, _payee, hint) {
    if (hint.includes('[fail]')) return { result: 'fail', detail: 'mock: 渠道明确失败' };
    if (hint.includes('[unknown')) return { result: 'unknown', detail: 'mock: 发起后结果不明，需查询' };
    return { result: 'success', detail: 'mock: 打款成功' };
  },
  query(_paymentNo, hint, queriedBefore) {
    if (hint.includes('[unknown-fail]')) {
      return queriedBefore
        ? { result: 'fail', detail: 'mock: 查询确认失败' }
        : { result: 'unknown', detail: 'mock: 首次查询仍结果不明' };
    }
    if (hint.includes('[unknown-success]')) {
      return queriedBefore
        ? { result: 'success', detail: 'mock: 查询确认成功' }
        : { result: 'unknown', detail: 'mock: 首次查询仍结果不明' };
    }
    return { result: 'unknown', detail: 'mock: 结果不明，请人工核验' };
  },
};

export function getTransferAdapter() {
  return mockAdapter; // wechat 模式在支付侧能力确认后接入
}
