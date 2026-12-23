import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Input, Button, Toast, Result } from 'antd-mobile';
import { api } from '../api';

// 地推员 H5（免登录公开页）：司机填写姓名/手机号/物料码 → 提交进入后台【申请审批】
// 链接可带 ?p=地推员标识 用于来源追踪；审核通过后平台为司机开通分佣工作台账号
export default function ApplyCardPage() {
  const [params] = useSearchParams();
  const promoter = params.get('p') || '';
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [materialCode, setMaterialCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);

  const submit = async () => {
    if (name.trim().length < 2) { Toast.show('请填写司机姓名（至少 2 个字）'); return; }
    if (!/^1\d{10}$/.test(phone.trim())) { Toast.show('请填写正确的 11 位手机号'); return; }
    if (!materialCode.trim()) { Toast.show('请填写卡片上的物料码'); return; }
    setLoading(true);
    try {
      await api('POST', '/api/public/apply-card', {
        name: name.trim(),
        phone: phone.trim(),
        materialCode: materialCode.trim(),
        promoter: promoter || undefined,
      });
      setDone(true);
    } catch (e: any) {
      Toast.show(e.message);
    } finally {
      setLoading(false);
    }
  };

  if (done) {
    return (
      <div style={{ maxWidth: 480, margin: '0 auto', minHeight: '100vh', background: '#f6f7fb', padding: 24 }}>
        <div style={{ background: '#fff', borderRadius: 16, padding: 24, marginTop: 48 }}>
          <Result status="success" title="提交成功" description="平台审核通过后，将通过您预留的手机号为您开通分佣工作台账号，届时可登录查看订单与收益。" />
          <Button
            block
            size="large"
            style={{ marginTop: 12 }}
            onClick={() => { setDone(false); setName(''); setPhone(''); setMaterialCode(''); }}
          >
            为下一位司机登记
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 480, margin: '0 auto', minHeight: '100vh', background: '#f6f7fb', padding: 24 }}>
      <div style={{ marginTop: 36, textAlign: 'center' }}>
        <div style={{ fontSize: 24, fontWeight: 700 }}>听着游 · 司机领卡登记</div>
        <div style={{ color: '#999', marginTop: 8, fontSize: 13 }}>
          填写信息并提交，平台审核通过后即成为分佣用户
        </div>
      </div>

      <div style={{ marginTop: 32, background: '#fff', borderRadius: 16, padding: 24 }}>
        <div style={{ marginBottom: 16 }}>
          <div style={{ color: '#666', fontSize: 13, marginBottom: 6 }}>司机姓名</div>
          <Input value={name} onChange={setName} placeholder="请输入真实姓名" clearable maxLength={20} />
        </div>
        <div style={{ marginBottom: 16 }}>
          <div style={{ color: '#666', fontSize: 13, marginBottom: 6 }}>手机号</div>
          <Input value={phone} onChange={setPhone} placeholder="11 位手机号（用于开通工作台账号）" clearable maxLength={11} type="tel" />
        </div>
        <div style={{ marginBottom: 16 }}>
          <div style={{ color: '#666', fontSize: 13, marginBottom: 6 }}>物料码</div>
          <Input
            value={materialCode}
            onChange={(v) => setMaterialCode(v.toLowerCase())}
            placeholder="卡片二维码下方的 8 位物料码"
            clearable
            maxLength={16}
            style={{ fontFamily: 'monospace' }}
          />
          <div style={{ color: '#999', fontSize: 12, marginTop: 6 }}>
            物料码印在实体卡片的二维码下方，请照抄输入。
          </div>
        </div>
        <Button color="primary" block size="large" loading={loading} onClick={submit}>
          提交登记
        </Button>
        <div style={{ color: '#999', fontSize: 12, marginTop: 12, lineHeight: 1.7 }}>
          提交后进入平台审核。审核通过后：
          <br />
          1. 您将获得工作台登录账号（登录名即手机号）；
          <br />
          2. 这张物料卡上的二维码挂牌后，乘客扫码购买您即可获得分佣；
          <br />
          3. 登录分佣工作台查看订单、收益与我的物料卡。
        </div>
      </div>

      {promoter && (
        <div style={{ textAlign: 'center', color: '#bbb', fontSize: 12, marginTop: 16 }}>
          推广渠道：{promoter}
        </div>
      )}
    </div>
  );
}
