import { useEffect, useState } from 'react';
import { Tabs, Toast } from 'antd-mobile';
import { api, fen2yuan } from '../api';

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ flex: 1, background: '#fff', borderRadius: 12, padding: 14, textAlign: 'center' }}>
      <div style={{ fontSize: 20, fontWeight: 800 }}>{value}</div>
      <div style={{ fontSize: 12, color: '#999', marginTop: 4 }}>{label}</div>
    </div>
  );
}

export default function StatsPage() {
  const [range, setRange] = useState<'today' | 'last7' | 'total'>('today');
  const [data, setData] = useState<any>(null);

  const load = async () => {
    try {
      setData(await api('GET', `/api/guide/me/stats?range=${range}`));
    } catch (e: any) {
      Toast.show(e.message);
    }
  };
  useEffect(() => {
    load();
  }, [range]);

  if (!data) return null;

  return (
    <div>
      <Tabs
        activeKey={range}
        onChange={(k) => setRange(k as any)}
        style={{ ['--adm-color-primary' as any]: '#ff7a2f' }}
      >
        <Tabs.Tab title="今日" key="today" />
        <Tabs.Tab title="近7日" key="last7" />
        <Tabs.Tab title="累计" key="total" />
      </Tabs>
      <div style={{ padding: 16 }}>
        <div style={{ display: 'flex', gap: 12 }}>
          <Metric label="扫码访客（去重）" value={String(data.scanVisitors ?? 0)} />
          <Metric label="新增注册" value={String(data.registrations ?? 0)} />
        </div>
        <div style={{ display: 'flex', gap: 12, marginTop: 12 }}>
          <Metric label="新增绑定" value={String(data.newBindings ?? 0)} />
          <Metric label="支付笔数" value={String(data.payCount ?? 0)} />
        </div>
        <div style={{ display: 'flex', gap: 12, marginTop: 12 }}>
          <Metric label="有效成交（元）" value={fen2yuan(data.validDealFen)} />
          <Metric label="开始收听" value={String(data.listeningCount ?? 0)} />
        </div>
        <div style={{ display: 'flex', gap: 12, marginTop: 12 }}>
          <Metric label="退款笔数" value={String(data.refundCount ?? 0)} />
          <Metric label="退款金额（元）" value={fen2yuan(data.refundFen)} />
        </div>

        <div style={{ background: '#fff', borderRadius: 12, padding: 16, marginTop: 12, fontSize: 13, color: '#666' }}>
          <div style={{ fontWeight: 700, color: '#333', marginBottom: 6 }}>口径说明</div>
          扫码访客：成功通过您专属码进入的可识别访客，同一访客当日去重；
          <br />
          新增注册：期内完成手机号登录注册的去重用户数，与扫码、绑定分开统计；
          <br />
          新增绑定：期内正式建立邀请关系的去重用户数，与扫码或注册人数分开；
          <br />
          开始收听：购买后开始收听的订单数，用于判断推荐质量；
          <br />
          有效成交：支付成功且未发生退款成功的订单（部分或全额退款均不计）。
        </div>
      </div>
    </div>
  );
}
