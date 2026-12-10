import { useEffect, useState } from 'react';
import { Card, Segmented, Spin, Table, App as AntApp } from 'antd';
import { api, fen2yuan } from '../api';

const METRICS: [string, string, (v: any) => string][] = [
  ['scanVisitors', '扫码访客（去重）', (v) => String(v ?? 0)],
  ['newBindings', '新增绑定', (v) => String(v ?? 0)],
  ['payCount', '支付笔数', (v) => String(v ?? 0)],
  ['validDealCount', '有效成交', (v) => String(v ?? 0)],
  ['validDealFen', '有效成交金额（元）', fen2yuan],
  ['activeGuides', '活跃导游（有真实扫码）', (v) => String(v ?? 0)],
  ['refundCount', '退款笔数', (v) => String(v ?? 0)],
];

export default function OverviewPage() {
  const [range, setRange] = useState<'today' | 'last7' | 'total'>('today');
  const [data, setData] = useState<any>(null);
  const [daily, setDaily] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      const [o, d] = await Promise.all([
        api('GET', `/api/admin/stats/overview?range=${range}`),
        api('GET', '/api/admin/stats/daily-visitors?days=14'),
      ]);
      setData(o);
      setDaily(d);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    load();
  }, [range]);

  const pools = data?.balances ?? {};
  const poolCards: [string, string, string][] = [
    ['pending_settle_fen', '待结算', '#fa8c16'],
    ['withdrawable_fen', '可提现', '#52c41a'],
    ['frozen_fen', '冻结', '#ff4d4f'],
    ['pending_deduct_fen', '待抵扣', '#722ed1'],
    ['occupied_fen', '提现占用', '#1677ff'],
    ['paid_out_fen', '已打款', '#13c2c2'],
  ];

  return (
    <Spin spinning={loading}>
      <Segmented
        options={[
          { label: '今日', value: 'today' },
          { label: '近7日', value: 'last7' },
          { label: '累计', value: 'total' },
        ]}
        value={range}
        onChange={(v) => setRange(v as any)}
        style={{ marginBottom: 16 }}
      />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 12 }}>
        {METRICS.map(([k, label, fmt]) => (
          <Card key={k} size="small">
            <div style={{ color: '#999', fontSize: 12 }}>{label}</div>
            <div style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>{fmt(data?.[k])}</div>
          </Card>
        ))}
      </div>

      <Card title="资金池（全平台导游合计）" size="small" style={{ marginTop: 16 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 12 }}>
          {poolCards.map(([k, label, color]) => (
            <div key={k} style={{ padding: 12, background: '#fafafa', borderRadius: 8 }}>
              <div style={{ color: '#999', fontSize: 12 }}>{label}</div>
              <div style={{ fontSize: 18, fontWeight: 700, color }}>¥{fen2yuan(pools[k])}</div>
            </div>
          ))}
        </div>
      </Card>

      <Card title="近 14 日扫码访客（日内去重）" size="small" style={{ marginTop: 16 }}>
        <Table
          size="small"
          pagination={false}
          dataSource={daily}
          rowKey="day"
          columns={[
            { title: '日期', dataIndex: 'day' },
            { title: '去重访客', dataIndex: 'visitors' },
          ]}
        />
      </Card>
    </Spin>
  );
}
