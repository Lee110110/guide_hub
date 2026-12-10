import { useEffect, useState } from 'react';
import { Table, Modal, Form, Input, Select, InputNumber, Button, Tag, App as AntApp, Alert } from 'antd';
import { api, fen2yuan, ts2str, ORDER_TYPE_TEXT } from '../api';

const STATUS: Record<string, { text: string; color: string }> = {
  processing: { text: '处理中（涉单佣金已冻结）', color: 'red' },
  completed: { text: '已完成（佣金已撤销/扣回）', color: 'default' },
  cancelled: { text: '已取消（佣金已解冻）', color: 'green' },
};

export default function AfterSalesPage() {
  const [rows, setRows] = useState<any[]>([]);
  const [status, setStatus] = useState('processing');
  const [open, setOpen] = useState(false);
  const [form] = Form.useForm();
  const { message, modal } = AntApp.useApp();

  const load = async () => setRows(await api('GET', `/api/admin/after-sales?status=${status}`));
  useEffect(() => {
    load();
  }, [status]);

  const register = async () => {
    const v = await form.validateFields();
    const r = await api('POST', '/api/admin/after-sales', v);
    message.success(r.commission ? `已登记并冻结佣金（${r.commission.status}）` : '已登记（该订单无佣金）');
    setOpen(false);
    form.resetFields();
    load();
  };

  const complete = (r: any) => {
    modal.confirm({
      title: '确认退款完成？',
      content: `退款完成（部分或全额）后整单佣金撤销，订单不计有效成交。当前登记金额：¥${fen2yuan(r.refund_fen || 0)}`,
      okText: '确认完成',
      onOk: async () => {
        const out = await api('PATCH', `/api/admin/after-sales/${r.id}/complete`, { refundFen: r.refund_fen || 0 });
        message.success(`佣金状态：${out.commission?.status ?? '无佣金'}`);
        load();
      },
    });
  };

  const cancel = (r: any) => {
    modal.confirm({
      title: '取消该退款申请？',
      content: '取消后经校验解除涉单佣金冻结，订单恢复有效成交。',
      onOk: async () => {
        await api('PATCH', `/api/admin/after-sales/${r.id}/cancel`, {});
        message.success('已取消并解冻');
        load();
      },
    });
  };

  return (
    <div>
      <Alert
        type="warning"
        showIcon
        style={{ marginBottom: 12 }}
        message="客服一登记售后即触发涉单佣金冻结，不能只写备注不影响结算；退款成功（部分或全额）整单佣金撤销。"
      />
      <div style={{ marginBottom: 12, display: 'flex', gap: 8 }}>
        <Select
          style={{ width: 200 }}
          value={status}
          onChange={setStatus}
          options={Object.entries(STATUS).map(([v, s]) => ({ label: s.text, value: v }))}
        />
        <Button type="primary" onClick={() => setOpen(true)}>
          登记售后
        </Button>
      </div>
      <Table
        rowKey="id"
        size="small"
        dataSource={rows}
        columns={[
          { title: 'ID', dataIndex: 'id' },
          { title: '订单号', dataIndex: 'order_no' },
          { title: '导游', render: (_, r) => (r.guide_no ? `${r.guide_no} ${r.guide_name}` : '-') },
          { title: '商品', render: (_, r) => `${ORDER_TYPE_TEXT[r.order_type] ?? ''} ${r.goods_name ?? ''}` },
          { title: '类型', render: (_, r) => (r.type === 'full' ? '全额' : '部分') },
          { title: '登记退款额（元）', render: (_, r) => fen2yuan(r.refund_fen) },
          { title: '状态', dataIndex: 'status', render: (s) => <Tag color={STATUS[s]?.color}>{STATUS[s]?.text}</Tag> },
          { title: '原因', dataIndex: 'reason' },
          { title: '登记人', dataIndex: 'registered_by' },
          { title: '登记时间', render: (_, r) => ts2str(r.created_at) },
          {
            title: '操作',
            render: (_, r) =>
              r.status === 'processing' ? (
                <span>
                  <Button size="small" type="primary" onClick={() => complete(r)}>
                    退款完成
                  </Button>{' '}
                  <Button size="small" onClick={() => cancel(r)}>
                    取消申请
                  </Button>
                </span>
              ) : (
                '-'
              ),
          },
        ]}
      />

      <Modal title="登记售后（立即冻结涉单佣金）" open={open} onCancel={() => setOpen(false)} onOk={register} destroyOnClose>
        <Form form={form} layout="vertical">
          <Form.Item name="orderNo" label="订单号" rules={[{ required: true }]}>
            <Input placeholder="如 DEMO-1002" />
          </Form.Item>
          <Form.Item name="type" label="退款类型" initialValue="full">
            <Select
              options={[
                { label: '全额退款', value: 'full' },
                { label: '部分退款', value: 'partial' },
              ]}
            />
          </Form.Item>
          <Form.Item name="refundFen" label="退款金额（分）">
            <InputNumber min={0} style={{ width: '100%' }} placeholder="如 990" />
          </Form.Item>
          <Form.Item name="reason" label="原因（必填）" rules={[{ required: true }]}>
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
