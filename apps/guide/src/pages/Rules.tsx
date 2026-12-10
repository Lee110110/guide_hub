import { useEffect, useState } from 'react';
import { Toast } from 'antd-mobile';
import { api, ts2str } from '../api';

export default function RulesPage() {
  const [data, setData] = useState<any>(null);
  useEffect(() => {
    api('GET', '/api/guide/me/rules').then(setData).catch((e) => Toast.show(e.message));
  }, []);
  if (!data) return null;
  return (
    <div style={{ padding: 16 }}>
      <div style={{ background: 'linear-gradient(135deg,#ff7a2f,#ff9a52)', borderRadius: 16, padding: 20, color: '#fff' }}>
        <div style={{ display: 'flex', gap: 24 }}>
          <div>
            <div style={{ fontSize: 12, opacity: 0.9 }}>推广佣金比例</div>
            <div style={{ fontSize: 30, fontWeight: 800 }}>{data.rateText}</div>
          </div>
          <div>
            <div style={{ fontSize: 12, opacity: 0.9 }}>结算等待期</div>
            <div style={{ fontSize: 30, fontWeight: 800 }}>{data.waitingDays} 天</div>
          </div>
        </div>
        <div style={{ fontSize: 12, opacity: 0.85, marginTop: 8 }}>
          生效时间：{ts2str(data.effectiveFrom)} · 规则版本以您订单下单时为准
        </div>
      </div>
      <div style={{ background: '#fff', borderRadius: 12, padding: 16, marginTop: 12, fontSize: 14, color: '#444', lineHeight: 2, whiteSpace: 'pre-wrap' }}>
        {data.ruleText}
      </div>
      <div style={{ background: '#fff', borderRadius: 12, padding: 16, marginTop: 12, fontSize: 12, color: '#999', lineHeight: 1.8 }}>
        有疑问或对佣金/提现有异议，可在「反馈」页提交并关联订单号或提现记录，
        平台客服会跟进处理；也可通过小程序「联系客服」添加客服微信。
      </div>
    </div>
  );
}
