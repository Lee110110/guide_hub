import { useEffect, useState } from 'react';
import { Table, Tag, Button, Modal, Input, App as AntApp, Space } from 'antd';
import { api, ts2str } from '../api';

const CATEGORY: Record<string, string> = { commission: '订单佣金', withdrawal: '提现', other: '其他' };

export default function FeedbacksPage() {
  const [rows, setRows] = useState<any[]>([]);
  const { modal, message } = AntApp.useApp();

  const load = async () => setRows(await api('GET', '/api/admin/feedbacks'));
  useEffect(() => {
    load();
  }, []);

  const reply = (r: any) => {
    let text = '';
    Modal.confirm({
      title: `回复反馈 #${r.id}${r.order_no ? `（订单 ${r.order_no}）` : ''}`,
      content: (
        <div style={{ marginTop: 8 }}>
          <div style={{ color: '#666', marginBottom: 8 }}>{r.content}</div>
          <Input.TextArea rows={3} onChange={(e) => (text = e.target.value)} placeholder="回复内容（导游端可见）" />
        </div>
      ),
      okText: '回复并了结',
      onOk: async () => {
        await api('PATCH', `/api/admin/feedbacks/${r.id}`, { reply: text, resolve: !!text });
        message.success('已回复');
        load();
      },
    });
  };

  return (
    <Table
      rowKey="id"
      size="small"
      dataSource={rows}
      columns={[
        { title: 'ID', dataIndex: 'id' },
        { title: '导游ID', dataIndex: 'guide_id' },
        { title: '类别', dataIndex: 'category', render: (c) => CATEGORY[c] ?? c },
        { title: '内容', dataIndex: 'content' },
        { title: '关联订单', dataIndex: 'order_no', render: (v) => v || '-' },
        {
          title: '状态',
          dataIndex: 'status',
          render: (s, r) => (s === 'open' ? <Tag color="red">待处理</Tag> : <Tag color="green">已了结</Tag>),
        },
        { title: '回复', dataIndex: 'reply', render: (v) => v || '-' },
        { title: '时间', render: (_, r) => ts2str(r.created_at) },
        {
          title: '操作',
          render: (_, r) => (r.status === 'open' ? <Button size="small" onClick={() => reply(r)}>回复/了结</Button> : '-'),
        },
      ]}
    />
  );
}
