import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Input, Button, Toast, Result } from 'antd-mobile';
import { api } from '../api';

// 地推员 H5（免登录公开页）：用户填写用户名/手机号（短信验证）/兑换码或邀请码（选填）→ 提交进入后台【申请审批】
// 兑换码 = 预印物料卡（审批后二级+关联物料卡）；邀请码 = 一级分佣者招募二级（审批后二级+挂靠）；不填 = 申请一级（审批后一级）
// 提交后弹出「关注听着游服务号」二维码 → 识别关注后获取用户 openId（分账收款方）
// 链接可带 ?p=地推员标识 用于来源追踪；审核通过后平台为用户开通分佣工作台账号
export default function ApplyCardPage() {
  const [params] = useSearchParams();
  const promoter = params.get('p') || '';
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [smsCode, setSmsCode] = useState('');
  const [materialCode, setMaterialCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [smsSending, setSmsSending] = useState(false);
  const [countdown, setCountdown] = useState(0);
  const [step, setStep] = useState<'form' | 'follow' | 'done'>('form');
  const [followToken, setFollowToken] = useState('');
  const [qr, setQr] = useState<{ bound: boolean; mode?: string; qrUrl?: string } | null>(null);
  const [qrError, setQrError] = useState('');
  const [openidBound, setOpenidBound] = useState(false);
  const timerRef = useRef<any>(null);

  // 验证码 60 秒倒计时
  useEffect(() => {
    if (countdown <= 0) return;
    const t = setTimeout(() => setCountdown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [countdown]);

  const sendSms = async () => {
    if (countdown > 0) return;
    if (!/^1\d{10}$/.test(phone.trim())) { Toast.show('请先填写正确的 11 位手机号'); return; }
    setSmsSending(true);
    try {
      const r = await api('POST', '/api/public/sms-code', { phone: phone.trim() });
      setCountdown(60);
      if (r.mode === 'mock' && r.mockCode) {
        setSmsCode(r.mockCode);
        Toast.show('演示模式：验证码已自动填入');
      } else {
        Toast.show('验证码已发送，请查收短信');
      }
    } catch (e: any) {
      Toast.show(e.message);
    } finally {
      setSmsSending(false);
    }
  };

  const submit = async () => {
    if (name.trim().length < 2) { Toast.show('请填写用户名（至少 2 个字）'); return; }
    if (!/^1\d{10}$/.test(phone.trim())) { Toast.show('请填写正确的 11 位手机号'); return; }
    if (!/^\d{6}$/.test(smsCode.trim())) { Toast.show('请填写 6 位短信验证码'); return; }
    setLoading(true);
    try {
      const r = await api('POST', '/api/public/apply-card', {
        name: name.trim(),
        phone: phone.trim(),
        smsCode: smsCode.trim(),
        materialCode: materialCode.trim(),
        promoter: promoter || undefined,
      });
      setFollowToken(r.followToken);
      setStep('follow');
    } catch (e: any) {
      Toast.show(e.message);
    } finally {
      setLoading(false);
    }
  };

  // 关注步骤：拉取服务号带参二维码 + 轮询是否已关注（获取 openId）
  useEffect(() => {
    if (step !== 'follow' || !followToken) return;
    let cancelled = false;
    api('GET', `/api/public/follow-qr?token=${encodeURIComponent(followToken)}`)
      .then((r) => {
        if (cancelled) return;
        if (r.bound) {
          setOpenidBound(true);
          setStep('done');
        } else {
          setQr(r);
        }
      })
      .catch((e) => !cancelled && setQrError(e.message));
    timerRef.current = setInterval(async () => {
      try {
        const s = await api('GET', `/api/public/apply-status?token=${encodeURIComponent(followToken)}`);
        if (s.openidBound && !cancelled) {
          setOpenidBound(true);
          setStep('done');
        }
      } catch {
        /* 轮询失败忽略，下轮重试 */
      }
    }, 2000);
    return () => {
      cancelled = true;
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [step, followToken]);

  if (step === 'follow') {
    return (
      <div style={{ maxWidth: 480, margin: '0 auto', minHeight: '100vh', background: '#f6f7fb', padding: 24 }}>
        <div style={{ marginTop: 24, textAlign: 'center' }}>
          <div style={{ fontSize: 20, fontWeight: 700 }}>登记已提交 · 最后一步</div>
          <div style={{ color: '#666', marginTop: 8, fontSize: 13, lineHeight: 1.7 }}>
            请长按识别或扫描下方二维码<br />关注「听着游」服务号，用于接收收益到账
          </div>
        </div>
        <div style={{ background: '#fff', borderRadius: 16, padding: 24, marginTop: 20, textAlign: 'center' }}>
          {qrError ? (
            <div style={{ color: '#ef4444', fontSize: 13 }}>二维码加载失败：{qrError}</div>
          ) : qr?.qrUrl ? (
            <img src={qr.qrUrl} alt="关注听着游服务号" style={{ width: 220, height: 220, borderRadius: 12 }} />
          ) : (
            <div style={{ height: 220, lineHeight: '220px', color: '#999' }}>二维码加载中…</div>
          )}
          <div style={{ color: '#999', fontSize: 12, marginTop: 12, lineHeight: 1.8 }}>
            关注后本页会自动跳转完成，无需其他操作
            {qr?.mode === 'mock' && (
              <div style={{ color: '#b06a1d' }}>（演示模式：用手机浏览器扫码打开模拟关注页即可）</div>
            )}
          </div>
          <Button
            block
            size="small"
            style={{ marginTop: 16 }}
            onClick={() => { setOpenidBound(false); setStep('done'); }}
          >
            暂不关注，直接完成
          </Button>
        </div>
      </div>
    );
  }

  if (step === 'done') {
    return (
      <div style={{ maxWidth: 480, margin: '0 auto', minHeight: '100vh', background: '#f6f7fb', padding: 24 }}>
        <div style={{ background: '#fff', borderRadius: 16, padding: 24, marginTop: 48 }}>
          <Result
            status="success"
            title="提交成功"
            description={
              openidBound
                ? '已获取关注信息，平台审核通过后，将通过您预留的手机号为您开通分佣工作台账号，届时可登录查看订单与收益。'
                : '平台审核通过后，将通过您预留的手机号为您开通分佣工作台账号，届时可登录查看订单与收益。未关注服务号可能导致收益无法到账，可随时回到本页完成关注。'
            }
          />
          <Button
            block
            size="large"
            style={{ marginTop: 12 }}
            onClick={() => { setStep('form'); setQr(null); setQrError(''); setOpenidBound(false); setName(''); setPhone(''); setSmsCode(''); setMaterialCode(''); setFollowToken(''); }}
          >
            为下一位用户登记
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 480, margin: '0 auto', minHeight: '100vh', background: '#f6f7fb', padding: 24 }}>
      <div style={{ marginTop: 36, textAlign: 'center' }}>
        <div style={{ fontSize: 24, fontWeight: 700 }}>用户注册登记卡</div>
        <div style={{ color: '#999', marginTop: 8, fontSize: 13 }}>
          填写信息并提交，平台审核通过后即成为分佣用户
        </div>
      </div>

      <div style={{ marginTop: 32, background: '#fff', borderRadius: 16, padding: 24 }}>
        <div style={{ marginBottom: 16 }}>
          <div style={{ color: '#666', fontSize: 13, marginBottom: 6 }}>用户名</div>
          <Input value={name} onChange={setName} placeholder="请输入用户名" clearable maxLength={20} />
        </div>
        <div style={{ marginBottom: 16 }}>
          <div style={{ color: '#666', fontSize: 13, marginBottom: 6 }}>手机号</div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <div style={{ flex: 1 }}>
              <Input value={phone} onChange={setPhone} placeholder="11 位手机号" clearable maxLength={11} type="tel" />
            </div>
            <Button
              size="small"
              style={{ whiteSpace: 'nowrap', padding: '0 12px' }}
              disabled={countdown > 0}
              loading={smsSending}
              onClick={sendSms}
            >
              {countdown > 0 ? `${countdown}s 后重发` : '获取验证码'}
            </Button>
          </div>
        </div>
        <div style={{ marginBottom: 16 }}>
          <div style={{ color: '#666', fontSize: 13, marginBottom: 6 }}>短信验证码</div>
          <Input
            value={smsCode}
            onChange={(v) => setSmsCode(v.replace(/\D/g, ''))}
            placeholder="6 位短信验证码"
            clearable
            maxLength={6}
            type="tel"
            style={{ fontFamily: 'monospace', letterSpacing: 4 }}
          />
        </div>
        <div style={{ marginBottom: 16 }}>
          <div style={{ color: '#666', fontSize: 13, marginBottom: 6 }}>兑换码 / 邀请码（选填）</div>
          <Input
            value={materialCode}
            onChange={(v) => setMaterialCode(v.toLowerCase())}
            placeholder="卡片上的兑换码，或一级分佣者的邀请码"
            clearable
            maxLength={16}
            style={{ fontFamily: 'monospace' }}
          />
          <div style={{ color: '#999', fontSize: 12, marginTop: 6, lineHeight: 1.7 }}>
            地推用户请填实体卡片二维码下方的兑换码；二级分佣者注册请填写一级分佣者提供的邀请码；
            <b>不填则申请成为一级分佣用户</b>（需平台审核）。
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
          2. 这张卡上的二维码挂牌后，乘客扫码购买您即可获得分佣；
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