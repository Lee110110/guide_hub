import { useEffect, useRef, useState } from 'react';
import { Toast, Button } from 'antd-mobile';
import { toPng } from 'html-to-image';
import { api, getToken } from '../api';

// 手卡模板（全局统一 v1）：导游展示名 + 编号 + 专属码 + 落地二维码 + 简短使用说明
export default function CardPage() {
  const [card, setCard] = useState<any>(null);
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
      a.download = `听着游手卡-${card.guideNo}.png`;
      a.click();
    } catch {
      Toast.show('下载失败，可长按二维码保存');
    }
  };

  if (!card) return null;
  const qrUrl = `/api/guide/me/card/qrcode.png?token=${getToken()}`;

  return (
    <div style={{ padding: 16 }}>
      <div
        ref={ref}
        style={{
          background: 'linear-gradient(160deg,#fff6ed,#ffffff 55%)',
          border: '1px solid #ffe3c2',
          borderRadius: 20,
          padding: 24,
          textAlign: 'center',
        }}
      >
        <div style={{ fontSize: 12, color: '#b06a1d', letterSpacing: 2 }}>听着游 · 全国景区语音讲解</div>
        <div style={{ fontSize: 22, fontWeight: 800, marginTop: 6 }}>{card.displayName}</div>
        <div style={{ fontSize: 12, color: '#999', marginTop: 2 }}>
              {card.guideNo} · 专属码 {card.code}
        </div>
        <div style={{ margin: '16px auto', display: 'inline-block', background: '#fff', padding: 12, borderRadius: 16 }}>
          <img src={qrUrl} width={200} height={200} alt="专属码" />
        </div>
        <div style={{ fontSize: 13, color: '#5c5c5c', lineHeight: 1.7 }}>
          下次自己逛景区，扫码就能听讲解
          <br />
          搜索任意景区 → 试听后开通 → 全国讲解畅听
        </div>
      </div>

      <div style={{ background: '#fff', borderRadius: 16, padding: 16, marginTop: 12, fontSize: 13, color: '#666', lineHeight: 1.8 }}>
        <div style={{ fontWeight: 700, color: '#333', marginBottom: 4 }}>使用说明</div>
        1. 游客微信扫码进入「听着游」小程序；
        2. 搜索想去的景区，免费试听 3 个指定景点；
        3. 购买单景区导览或全国会员后即可完整收听。
        <div style={{ marginTop: 4, color: '#999', fontSize: 12 }}>
          游客的扫码来源会自动记到您名下，购买成功即按合作规则计算推广收益。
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
