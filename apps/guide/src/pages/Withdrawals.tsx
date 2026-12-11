import { useEffect, useState } from 'react';
import { Button, Toast, Dialog, Input, List } from 'antd-mobile';
import { useNavigate } from 'react-router-dom';
import { api, fen2yuan, ts2str, WITHDRAWAL_STATUS } from '../api';

export default function WithdrawalsPage() {
  const nav = useNavigate();
  const [w, setW] = useState<any>(null);
  const [wechat, setWechat] = useState<any>(null);
  const [rows, setRows] = useState<any[]>([]);
  const [note, setNote] = useState('');

  const load = async () => {
    try {
      const [wallet, list, wc] = await Promise.all([
        api('GET', '/api/guide/me/wallet'),
        api('GET', '/api/guide/me/withdrawals'),
        api('GET', '/api/guide/me/wechat'),
      ]);
      setW(wallet);
      setRows(list);
      setWechat(wc);
    } catch (e: any) {
      Toast.show(e.message);
    }
  };
  useEffect(() => {
    load();
  }, []);

  if (!w) return null;
  const b = w.balances;
  const wechatBound = !!wechat?.bound;
  const canApply = b.withdrawableFen >= 1000 && wechatBound;
  const activeExists = rows.some((r) => ['reviewing', 'transferring', 'unknown', 'on_hold'].includes(r.status));

  const apply = () => {
    Dialog.confirm({
      title: '确认提现全部可提现余额？',
      content: `将申请 ¥${fen2yuan(b.withdrawableFen)} 提现至微信零钱。提交后立即占用该余额，人工审核后 1-3 个工作日内到账；已有处理中申请时不可重复申请。`,
      onConfirm: async () => {
        try {
          await api('POST', '/api/guide/me/withdrawals', { note });
          Toast.show('已提交，等待人工审核');
          load();
        } catch (e: any) {
          Toast.show(e.message);
        }
      },
    });
  };

  return (
    <div style={{ padding: 16 }}>
      <div style={{ background: 'linear-gradient(135deg,#ff7a2f,#ff9a52)', borderRadius: 16, padding: 20, color: '#fff' }}>
        <div style={{ fontSize: 12, opacity: 0.9 }}>可提现余额（元）</div>
        <div style={{ fontSize: 34, fontWeight: 800 }}>{fen2yuan(b.withdrawableFen)}</div>
        <div style={{ fontSize: 12, opacity: 0.85, marginTop: 8 }}>
          提现占用 ¥{fen2yuan(b.occupiedFen)} · 待抵扣 ¥{fen2yuan(b.pendingDeductFen)}
        </div>
      </div>

      {!wechatBound && (
        <div
          onClick={() => nav('/wechat')}
          style={{
            background: '#fff7e8',
            border: '1px solid #ffd591',
            borderRadius: 12,
            padding: 14,
            marginTop: 12,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <div>
            <div style={{ fontWeight: 700, color: '#d46b08', fontSize: 14 }}>尚未绑定收款微信</div>
            <div style={{ fontSize: 12, color: '#8c6239', marginTop: 4 }}>
              提现将打款至微信零钱，请先完成绑定与实名校验
            </div>
          </div>
          <Button size="small" color="primary" onClick={() => nav('/wechat')}>
            去绑定
          </Button>
        </div>
      )}

      <div style={{ background: '#fff', borderRadius: 12, padding: 12, marginTop: 12 }}>
        <div style={{ fontSize: 13, color: '#666', marginBottom: 8 }}>给平台的备注（可不填）</div>
        <Input value={note} onChange={setNote} placeholder="如收款身份说明" clearable />
      </div>

      <Button color="primary" block size="large" style={{ marginTop: 12 }} disabled={!canApply || activeExists} onClick={apply}>
        {activeExists
          ? '已有处理中的申请'
          : !wechatBound
            ? '请先绑定收款微信'
            : canApply
              ? `申请提现 ¥${fen2yuan(b.withdrawableFen)}`
              : '满 10 元可提现'}
      </Button>

      <div style={{ marginTop: 8, fontSize: 12, color: '#999', textAlign: 'center' }}>
        满 10 元可申请全部可提现余额；人工审核通过后打款至微信零钱
      </div>

      <div style={{ marginTop: 20 }}>
        <div style={{ fontWeight: 700, margin: '8px 4px' }}>提现记录</div>
        {rows.length === 0 && <div style={{ color: '#999', textAlign: 'center', padding: 24 }}>暂无记录</div>}
        <List>
          {rows.map((r) => (
            <List.Item
              key={r.id}
              description={
                <div style={{ fontSize: 12, color: '#999', lineHeight: 1.8 }}>
                  {ts2str(r.created_at)}
                  {r.reject_reason && <div style={{ color: '#ff4d4f' }}>原因：{r.reject_reason}</div>}
                  {r.transfers?.length > 0 && (
                    <div>打款进度：{r.transfers.map((t: any) => `${t.action}(${t.result})`).join(' → ')}</div>
                  )}
                </div>
              }
            >
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ fontWeight: 600 }}>{WITHDRAWAL_STATUS[r.status] ?? r.status}</span>
                <span style={{ fontWeight: 700 }}>¥{fen2yuan(r.amount_fen)}</span>
              </div>
            </List.Item>
          ))}
        </List>
      </div>
    </div>
  );
}
