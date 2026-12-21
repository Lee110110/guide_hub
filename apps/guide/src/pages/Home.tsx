import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Toast, Dialog } from 'antd-mobile';
import { RightOutline } from 'antd-mobile-icons';
import { api, fen2yuan, setToken } from '../api';

// 分账模式钱包：佣金经微信支付分账实时打入受益人注册的微信零钱（无提现动作）
export default function HomePage() {
  const nav = useNavigate();
  const [w, setW] = useState<any>(null);
  const [me, setMe] = useState<any>(null);
  const [dist, setDist] = useState<any>(null);

  const load = async () => {
    try {
      const [wallet, me, d] = await Promise.all([
        api('GET', '/api/guide/me/wallet'),
        api('GET', '/api/guide/me'),
        api('GET', '/api/guide/me/distributor'),
      ]);
      setW(wallet);
      setMe(me);
      setDist(d);
    } catch (e: any) {
      Toast.show(e.message);
    }
  };
  useEffect(() => {
    load();
  }, []);

  if (!w) return null;
  const b = w.balances;

  const TIER_TEXT: Record<string, string> = {
    l1: '一级分佣用户',
    l2: '二级分佣用户',
  };

  const Row = ({ label, value, hint }: { label: string; value: string; hint?: string }) => (
    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '10px 0', borderBottom: '1px solid #f2f3f5' }}>
      <div>
        <div style={{ fontSize: 14 }}>{label}</div>
        {hint && <div style={{ fontSize: 11, color: '#999' }}>{hint}</div>}
      </div>
      <div style={{ fontWeight: 700 }}>{value}</div>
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
            {dist?.tier && (
              <div
                onClick={() => nav('/distributor')}
                style={{ display: 'inline-block', marginTop: 6, background: 'rgba(255,255,255,0.25)', borderRadius: 10, padding: '2px 10px', fontSize: 12 }}
              >
                {TIER_TEXT[dist.tier] ?? '普通用户'}{dist.roleName ? ` · ${dist.roleName}` : ''} ›
              </div>
            )}
          </div>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: 12, opacity: 0.9 }}>已分账到零钱（元）</div>
            <div style={{ fontSize: 32, fontWeight: 800 }}>{fen2yuan(b.sharedFen)}</div>
          </div>
        </div>
        <div style={{ marginTop: 14, fontSize: 12, opacity: 0.9, lineHeight: 1.7 }}>
          佣金通过微信支付分账实时打入您的收款微信（小程序注册微信）
          <br />
          {me?.hasOpenid
            ? '收款微信已就绪，分账将自动打入您的微信零钱'
            : '⚠ 尚未同步收款微信（请在小程序完成登录注册）'}
        </div>
      </div>

      <div style={{ background: '#fff', borderRadius: 16, padding: '8px 16px', marginTop: 12 }}>
        <Row label="待结算" value={fen2yuan(b.pendingSettleFen)} hint="等待期满且条件满足后发起分账" />
        <Row label="分账中" value={fen2yuan(b.sharingFen)} hint="分账指令已发出，等待微信确认结果" />
        <Row label="冻结" value={fen2yuan(b.frozenFen)} hint="处理中售后或风险冻结，解冻后恢复" />
        <Row label="待抵扣" value={fen2yuan(b.pendingDeductFen)} hint="退款后回退失败的追缴，后续分账收益优先抵扣" />
      </div>

      <div style={{ background: '#fff', borderRadius: 16, padding: '8px 16px', marginTop: 12 }}>
        <Row label="今日有效成交" value={`${w.todayValidDeals?.count ?? 0} 笔 / ¥${fen2yuan(w.todayValidDeals?.fen)}`} />
        <Row label="累计有效成交" value={`${w.totalValidDeals?.count ?? 0} 笔 / ¥${fen2yuan(w.totalValidDeals?.fen)}`} />
      </div>

      <div style={{ background: '#fff', borderRadius: 16, padding: '4px 16px', marginTop: 12 }}>
        {[
          ['/distributor', '分佣身份', dist?.tier === 'l1' ? '一级 · 升级/申请进度' : dist?.tier === 'l2' ? '二级 · 升级进度' : '普通用户 · 申请成为分佣用户'],
          ['/card', '我的手卡', '物料码锁客 · 邀请码发展下线'],
          ['/rules', '合作规则', '角色比例 · 锁客期 · 分账说明'],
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
