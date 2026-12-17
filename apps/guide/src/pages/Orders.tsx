import { useEffect, useState } from 'react';
import { Tabs, Toast, InfiniteScroll } from 'antd-mobile';
import { api, fen2yuan, ts2str, ORDER_TYPE_TEXT, COMMISSION_STATUS } from '../api';

const TONE: Record<string, string> = {
  pending_settle: '#fa8c16',
  sharing: '#1677ff',
  shared: '#52c41a',
  share_failed: '#ff4d4f',
  frozen: '#ff4d4f',
  revoked: '#999',
  pending_deduct: '#722ed1',
};

export default function OrdersPage() {
  const [range, setRange] = useState<'today' | 'last7' | 'total'>('last7');
  const [rows, setRows] = useState<any[]>([]);

  const load = async () => {
    try {
      setRows(await api('GET', `/api/guide/me/orders?range=${range}`));
    } catch (e: any) {
      Toast.show(e.message);
    }
  };
  useEffect(() => {
    load();
  }, [range]);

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
      <div style={{ padding: 12 }}>
        {rows.length === 0 && <div style={{ color: '#999', textAlign: 'center', marginTop: 48 }}>暂无订单</div>}
        {rows.map((o) => (
          <div key={o.orderNo} style={{ background: '#fff', borderRadius: 12, padding: 14, marginBottom: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <div style={{ fontWeight: 600 }}>
                {ORDER_TYPE_TEXT[o.orderType] ?? o.orderType} {o.goodsName}
              </div>
              <div style={{ fontWeight: 800, color: '#333' }}>+¥{fen2yuan(o.commissionFen)}</div>
            </div>
            <div style={{ color: '#999', fontSize: 12, marginTop: 6 }}>
              {ts2str(o.paidAt)} · 计佣基数 ¥{fen2yuan(o.baseFen)} · 比例 {o.rateBps ? (o.rateBps / 100).toFixed(0) + '%' : '-'}
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 8 }}>
              <div style={{ fontSize: 12, color: '#666' }}>
                {o.commissionStatus ? (
                  <>
                    <span style={{ color: TONE[o.commissionStatus], fontWeight: 700 }}>
                      {COMMISSION_STATUS[o.commissionStatus]?.text ?? o.commissionStatus}
                    </span>
                    {o.commissionStatus === 'pending_settle' && (
                      <span style={{ color: '#999' }}> · 预计 {ts2str(o.expectedSettleAt)} 满足条件后发起分账</span>
                    )}
                    {o.commissionStatus === 'share_failed' && (
                      <span style={{ color: '#999' }}> · 分账失败待平台处理，无需操作</span>
                    )}
                    {o.commissionStatus === 'pending_deduct' && (
                      <span style={{ color: '#999' }}> · 分账回退失败形成追缴，后续分账收益优先抵扣</span>
                    )}
                  </>
                ) : (
                  <span style={{ color: '#999' }}>{o.noCommissionReason || '未计佣'}</span>
                )}
              </div>
              {!o.validDeal && (
                <span style={{ fontSize: 12, color: '#ff4d4f' }}>退款 · 不计有效成交（¥{fen2yuan(o.refundFen)}）</span>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
