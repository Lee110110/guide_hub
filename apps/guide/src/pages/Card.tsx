import { useEffect, useRef, useState } from 'react';
import { Toast, Button, Tabs } from 'antd-mobile';
import { toPng } from 'html-to-image';
import { api, getToken } from '../api';

// 手卡模板（双码）：物料码（锁客，游客扫码建立购买归属）+ 邀请码（发展二级下线）
export default function CardPage() {
  const [card, setCard] = useState<any>(null);
  const [kind, setKind] = useState<'material' | 'invite'>('material');
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api('GET', '/api/guide/me/card').then(setCard).catch((e) => Toast.show(e.message));
  }, []);

  const download = async () => {
    if (!ref.current) return;
    try {
      const dataUrl = await toPng(ref.current, { pixelRatio: 2 });
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `听着游手卡-${card.guideNo}-${kind === 'material' ? '物料码' : '邀请码'}.png`;
      a.click();
    } catch {
      Toast.show('下载失败，可长按二维码保存');
    }
  };

  if (!card) return null;
  const qrUrl = (k: 'material' | 'invite') =>
    `/api/guide/me/card/qrcode.png?code=${k}&token=${getToken()}`;
  const code = kind === 'material' ? card.materialCode : card.inviteCode;
  const isInvite = kind === 'invite';
  const canInvite = card.distributorTier === 'l1' || card.distributorTier === 'l2';

  return (
    <div style={{ padding: 16 }}>
      {canInvite && (
        <Tabs
          activeKey={kind}
          onChange={(k) => setKind(k as any)}
          style={{ ['--adm-color-primary' as any]: '#ff7a2f', marginBottom: 12 }}
        >
          <Tabs.Tab title="物料码 · 锁客" key="material" />
          <Tabs.Tab title="邀请码 · 发展下线" key="invite" />
        </Tabs>
      )}
      {isInvite && !canInvite && (
        <div style={{ background: '#fff7e6', borderRadius: 12, padding: 12, fontSize: 12, color: '#874d00', marginBottom: 12, lineHeight: 1.7 }}>
          普通用户暂无邀请入口；成为一级/二级分佣用户后可用邀请码发展下线。
        </div>
      )}

      <div
        ref={ref}
        style={{
          background: isInvite
            ? 'linear-gradient(160deg,#f0fcfd,#ffffff 55%)'
            : 'linear-gradient(160deg,#fff6ed,#ffffff 55%)',
          border: isInvite ? '1px solid #c8f1f7' : '1px solid #ffe3c2',
          borderRadius: 20,
          padding: 24,
          textAlign: 'center',
        }}
      >
        <div style={{ fontSize: 12, color: isInvite ? '#0e7490' : '#b06a1d', letterSpacing: 2 }}>
          听着游 · 全国景区语音讲解
        </div>
        <div style={{ fontSize: 22, fontWeight: 800, marginTop: 6 }}>{card.displayName}</div>
        <div style={{ fontSize: 12, color: '#999', marginTop: 2 }}>
          {card.guideNo} · {isInvite ? '邀请码' : '专属物料码'} {code}
        </div>
        <div style={{ margin: '16px auto', display: 'inline-block', background: '#fff', padding: 12, borderRadius: 16 }}>
          <img src={qrUrl(kind)} width={200} height={200} alt={isInvite ? '邀请码' : '物料码'} />
        </div>
        <div style={{ fontSize: 13, color: '#5c5c5c', lineHeight: 1.7 }}>
          {isInvite ? (
            <>
              想一起推广赚佣金？扫码成为我的下线
              <br />
              下线推广的订单，我按二级比例获得收益
            </>
          ) : (
            <>
              下次自己逛景区，扫码就能听讲解
              <br />
              搜索任意景区 → 试听后开通 → 全国讲解畅听
            </>
          )}
        </div>
      </div>

      <div style={{ background: '#fff', borderRadius: 16, padding: 16, marginTop: 12, fontSize: 13, color: '#666', lineHeight: 1.8 }}>
        <div style={{ fontWeight: 700, color: '#333', marginBottom: 4 }}>使用说明</div>
        {isInvite ? (
          <>
            1. 对方微信扫码进入「听着游」小程序；
            2. 授权登录后自动成为您的二级下线（永久绑定）；
            3. 对方推广的订单按二级比例为您计佣，对方锁客的订单归对方计佣。
          </>
        ) : (
          <>
            1. 游客微信扫码进入「听着游」小程序；
            2. 搜索想去的景区，免费试听 3 个指定景点；
            3. 购买单景区导览或全国会员后即可完整收听。
          </>
        )}
        <div style={{ marginTop: 4, color: '#999', fontSize: 12 }}>
          {isInvite
            ? '邀请关系永久有效，仅平台管理员可解绑。'
            : '游客扫码后与您建立锁客关系，锁客期内（默认 90 天）的购买自动计佣，到期后自动失效。'}
        </div>
      </div>

      <Button color="primary" block size="large" style={{ marginTop: 16 }} onClick={download}>
        保存高清手卡图片
      </Button>
      <Button block size="large" style={{ marginTop: 8 }} onClick={() => { Toast.show('长按二维码图片也可保存'); }}>
        长按保存专属码
      </Button>
    </div>
  );
}
