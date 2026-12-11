import { useEffect, useState } from 'react';
import { Input, Button, Toast, Dialog, List } from 'antd-mobile';
import { api, ts2str } from '../api';

// 绑定收款微信：提现将打款至绑定的微信零钱（实名校验收款人）
// 正式模式为公众号网页授权自动获取 openId；演示模式输入实名即完成绑定（mock openId）
export default function WeChatPage() {
  const [bound, setBound] = useState<any>(null);
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(false);

  const load = async () => {
    try {
      setBound(await api('GET', '/api/guide/me/wechat'));
    } catch (e: any) {
      Toast.show(e.message);
    }
  };
  useEffect(() => {
    load();
  }, []);

  const bind = async () => {
    if (!name.trim() || name.trim().length < 2) {
      Toast.show('请填写收款人实名姓名（至少 2 个字）');
      return;
    }
    setLoading(true);
    try {
      const out = await api('POST', '/api/guide/me/wechat', { name: name.trim() });
      setBound(out);
      Dialog.alert({
        title: '绑定成功',
        content: `收款微信已绑定（${out.wxName}），提现申请将打款至此微信零钱。`,
      });
    } catch (e: any) {
      Toast.show(e.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{ padding: 16 }}>
      {bound?.bound ? (
        <>
          <div style={{ background: '#fff', borderRadius: 12, padding: 16 }}>
            <div style={{ fontWeight: 700, marginBottom: 12 }}>已绑定收款微信</div>
            <List>
              <List.Item extra={bound.wxName}>收款实名</List.Item>
              <List.Item extra={bound.wxOpenidMasked}>微信标识</List.Item>
              <List.Item extra={ts2str(bound.boundAt)}>绑定时间</List.Item>
            </List>
            <div style={{ fontSize: 12, color: '#999', marginTop: 12, lineHeight: 1.7 }}>
              提现申请将打款至此微信零钱（打款时进行实名校验）。
              <br />
              如需变更收款微信，请联系平台客服处理（防止账号被盗后修改收款人）。
            </div>
          </div>
        </>
      ) : (
        <>
          <div style={{ background: '#fff', borderRadius: 12, padding: 16, marginBottom: 12 }}>
            <div style={{ fontWeight: 700, marginBottom: 8 }}>为什么需要绑定收款微信？</div>
            <div style={{ fontSize: 13, color: '#666', lineHeight: 1.8 }}>
              提现金额将直接打款至您绑定的微信零钱（实时到账）。
              绑定时会校验收款实名，确保钱打到您本人微信。
              <b>未绑定收款微信无法发起提现申请。</b>
            </div>
          </div>
          <div style={{ background: '#fff', borderRadius: 12, padding: 16 }}>
            <div style={{ fontSize: 13, color: '#666', marginBottom: 6 }}>收款人实名姓名（须与微信实名一致）</div>
            <Input value={name} onChange={setName} placeholder="与微信支付实名相同的姓名" clearable />
            <Button color="primary" block size="large" style={{ marginTop: 12 }} loading={loading} onClick={bind}>
              绑定收款微信
            </Button>
            <div style={{ fontSize: 12, color: '#999', marginTop: 8, lineHeight: 1.6 }}>
              绑定后不可自行修改，如需变更请联系平台客服。
            </div>
          </div>
        </>
      )}
    </div>
  );
}
