import { useEffect, useState } from 'react';
import { Toast } from 'antd-mobile';
import { api } from '../api';

export default function RulesPage() {
  const [data, setData] = useState<any>(null);
  useEffect(() => {
    api('GET', '/api/guide/me/rules').then(setData).catch((e) => Toast.show(e.message));
  }, []);
  if (!data) return null;
  const TIER_TEXT: Record<string, string> = { l1: '一级', l2: '二级' };
  return (
    <div style={{ padding: 16 }}>
      <div style={{ background: 'linear-gradient(135deg,#ff7a2f,#ff9a52)', borderRadius: 16, padding: 20, color: '#fff' }}>
        <div style={{ display: 'flex', gap: 24 }}>
          <div>
            <div style={{ fontSize: 12, opacity: 0.9 }}>我的计佣比例</div>
            <div style={{ fontSize: 26, fontWeight: 800 }}>{data.rateText}</div>
          </div>
        </div>
        <div style={{ fontSize: 12, opacity: 0.85, marginTop: 8 }}>
          身份：{TIER_TEXT[data.tier] ?? '普通用户'}
          {data.roleName ? ` · 角色 ${data.roleName}` : ''}
          <br />
          锁客期：{data.lockInDays == null ? '永久' : `${data.lockInDays} 天`} · 升级阈值：{data.upgradeThreshold} 单
        </div>
      </div>
      <div style={{ background: '#fff', borderRadius: 12, padding: 16, marginTop: 12, fontSize: 14, color: '#444', lineHeight: 2, whiteSpace: 'pre-wrap' }}>
        {data.ruleText}
      </div>
      <div style={{ background: '#fff', borderRadius: 12, padding: 16, marginTop: 12, fontSize: 12, color: '#999', lineHeight: 1.8 }}>
        有疑问或对佣金计算有异议，可在「反馈」页提交并关联订单号，
        平台客服会跟进处理；也可通过小程序「联系客服」添加客服微信。
      </div>
    </div>
  );
}
