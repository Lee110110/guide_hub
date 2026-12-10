import { useEffect, useState } from 'react';
import { Toast, TextArea, Button, Selector, Input, List, Dialog } from 'antd-mobile';
import { api, ts2str } from '../api';

export default function FeedbackPage() {
  const [category, setCategory] = useState<string[]>(['commission']);
  const [content, setContent] = useState('');
  const [orderNo, setOrderNo] = useState('');
  const [rows, setRows] = useState<any[]>([]);

  const load = async () => setRows(await api('GET', '/api/guide/me/feedbacks'));
  useEffect(() => {
    load().catch((e) => Toast.show(e.message));
  }, []);

  const submit = async () => {
    if (!content.trim()) {
      Toast.show('请填写问题描述');
      return;
    }
    try {
      await api('POST', '/api/guide/me/feedbacks', {
        category: category[0],
        content,
        orderNo: orderNo || undefined,
      });
      Dialog.alert({ title: '已提交', content: '平台客服会尽快跟进处理。' });
      setContent('');
      setOrderNo('');
      load();
    } catch (e: any) {
      Toast.show(e.message);
    }
  };

  return (
    <div style={{ padding: 16 }}>
      <div style={{ background: '#fff', borderRadius: 12, padding: 16 }}>
        <div style={{ fontWeight: 700, marginBottom: 10 }}>问题反馈</div>
        <div style={{ fontSize: 13, color: '#666', marginBottom: 8 }}>问题类型</div>
        <Selector
          options={[
            { label: '订单佣金（未计佣/金额不符）', value: 'commission' },
            { label: '提现（异常/未到账）', value: 'withdrawal' },
            { label: '其他', value: 'other' },
          ]}
          value={category}
          onChange={(v) => setCategory(v as string[])}
          style={{ ['--adm-color-primary' as any]: '#ff7a2f' }}
        />
        <div style={{ fontSize: 13, color: '#666', margin: '12px 0 6px' }}>关联订单号（可选，便于核对）</div>
        <Input value={orderNo} onChange={setOrderNo} placeholder="如 DEMO-1002" clearable />
        <div style={{ fontSize: 13, color: '#666', margin: '12px 0 6px' }}>问题描述</div>
        <TextArea value={content} onChange={setContent} rows={4} maxLength={500} showCount placeholder="请描述遇到的问题、金额与时间" />
        <Button color="primary" block style={{ marginTop: 12 }} onClick={submit}>
          提交反馈
        </Button>
        <div style={{ fontSize: 12, color: '#999', marginTop: 8, lineHeight: 1.6 }}>
          也可在小程序「联系客服」页长按识别二维码添加客服微信直接沟通。
        </div>
      </div>

      <div style={{ background: '#fff', borderRadius: 12, marginTop: 12 }}>
        <List header="我的反馈">
          {rows.length === 0 && <div style={{ color: '#999', textAlign: 'center', padding: 20 }}>暂无</div>}
          {rows.map((r) => (
            <List.Item
              key={r.id}
              description={
                <div style={{ fontSize: 12, color: '#999', lineHeight: 1.8 }}>
                  {ts2str(r.created_at)}
                  {r.order_no && <div>关联订单：{r.order_no}</div>}
                  {r.reply && <div style={{ color: '#ff7a2f' }}>平台回复：{r.reply}</div>}
                </div>
              }
            >
              <div style={{ whiteSpace: 'pre-wrap' }}>
                {r.status === 'open' ? '⏳ 处理中 · ' : '✅ 已了结 · '}
                {r.content}
              </div>
            </List.Item>
          ))}
        </List>
      </div>
    </div>
  );
}
