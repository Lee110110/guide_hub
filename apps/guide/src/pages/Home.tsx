import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Toast, Dialog } from 'antd-mobile';
import { RightOutline } from 'antd-mobile-icons';
import { api, fen2yuan, setToken } from '../api';

export default function HomePage() {
  const nav = useNavigate();
  const [w, setW] = useState<any>(null);
  const [me, setMe] = useState<any>(null);

  const load = async () => {
    try {
      const [wallet, me] = await Promise.all([
        api('GET', '/api/guide/me/wallet'),
        api('GET', '/api/guide/me'),
      ]);
      setW(wallet);
      setMe(me);
    } catch (e: any) {
      Toast.show(e.message);
    }
  };
  useEffect(() => {
    load();
  }, []);

  if (!w) return null;
  const b = w.balances;

  const Row = ({ label, value, hint }: { label: string; value: string; hint?: string }) => (
    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '10px 0', borderBottom: '1px solid #f2f3f5' }}>
      <div>
        <div style={{ fontSize: 14 }}>{label}</div>
        {hint && <div style={{ fontSize: 11, color: '#999' }}>{hint}</div>}
      </div>
      <div style={{ fontWeight: 700 }}>¥{value}</div>
    </div>
  );

  return (
    <div style={{ padding: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 10 }}>
        <span
          onClick={() =>
            Dialog.confirm({
              title: '退出登录？',
              onConfirm: () => {
                setToken(null);
                nav('/login', { replace: true });
              },
            })
          }
          style={{ color: '#999', fontSize: 12, padding: '2px 8px' }}
        >
          退出登录
        </span>
      </div>
      <div style={{ background: 'linear-gradient(135deg,#ff7a2f,#ff9a52)', borderRadius: 16, padding: 20, color: '#fff' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <div>
            <div style={{ fontSize: 13, opacity: 0.9 }}>{me?.guideNo} · {me?.displayName}</div>
            <div style={{ fontSize: 12, opacity: 0.8, marginTop: 2 }}>
              {me?.status === 'active' ? '合作中' : me?.status === 'paused' ? '暂停新增推广' : '合作已终止'}
            </div>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: 12, opacity: 0.9 }}>可提现（元）</div>
            <div style={{ fontSize: 32, fontWeight: 800 }}>{fen2yuan(b.withdrawableFen)}</div>
          </div>
        </div>
        <div style={{ marginTop: 16 }}>
          <button
            onClick={() => nav('/withdrawals')}
            style={{
              background: '#fff',
              color: '#ff7a2f',
              border: 'none',
              borderRadius: 20,
              padding: '8px 24px',
              fontSize: 15,
              fontWeight: 700,
            }}
          >
            提现（满 10 元全额申请）
          </button>
        </div>
      </div>

      <div style={{ background: '#fff', borderRadius: 16, padding: '8px 16px', marginTop: 12 }}>
        <Row label="待结算" value={fen2yuan(b.pendingSettleFen)} hint="等待期满且条件满足后转可提现" />
        <Row label="冻结" value={fen2yuan(b.frozenFen)} hint="处理中售后或风险冻结，解冻后恢复" />
        <Row label="待抵扣" value={fen2yuan(b.pendingDeductFen)} hint="已打款后退款的扣回，后续新收益优先抵扣" />
        <Row label="提现占用" value={fen2yuan(b.occupiedFen)} hint="提现申请处理中，成功扣减/失败释放" />
        <Row label="累计已打款" value={fen2yuan(b.paidOutFen)} />
      </div>

      <div style={{ background: '#fff', borderRadius: 16, padding: '8px 16px', marginTop: 12 }}>
        <Row label="今日有效成交" value={`${w.todayValidDeals?.count ?? 0} 笔 / ¥${fen2yuan(w.todayValidDeals?.fen)}`} />
        <Row label="累计有效成交" value={`${w.totalValidDeals?.count ?? 0} 笔 / ¥${fen2yuan(w.totalValidDeals?.fen)}`} />
      </div>

      <div style={{ background: '#fff', borderRadius: 16, padding: '4px 16px', marginTop: 12 }}>
        {[
          ['/card', '我的手卡', '专属码 · 高清下载 · 使用说明'],
          ['/rules', '合作规则', '比例 · 结算 · 退款扣回说明'],
        ].map(([path, title, desc]) => (
          <div
            key={path}
            onClick={() => nav(path)}
            style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '14px 0', borderBottom: '1px solid #f2f3f5' }}
          >
            <div>
              <div style={{ fontWeight: 600 }}>{title}</div>
              <div style={{ fontSize: 12, color: '#999', marginTop: 2 }}>{desc}</div>
            </div>
            <RightOutline color="#ccc" />
          </div>
        ))}
      </div>
    </div>
  );
}
