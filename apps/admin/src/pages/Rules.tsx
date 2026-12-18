import { useEffect, useState } from 'react';
import { Table, Button, Modal, Form, InputNumber, Select, Input, App as AntApp, Alert } from 'antd';
import { api, ts2str } from '../api';

export default function RulesPage() {
  const [rows, setRows] = useState<any[]>([]);
  const [open, setOpen] = useState(false);
  const [form] = Form.useForm();
  const { modal } = AntApp.useApp();

  const load = async () => setRows(await api('GET', '/api/admin/rules'));
  useEffect(() => {
    load();
  }, []);

  const create = async () => {
    const v = await form.validateFields();
    await api('POST', '/api/admin/rules', {
      level1Bps: v.level1Percent * 100,
      level2Bps: v.level2Percent * 100,
      waitingDays: v.waitingDays,
      scope: v.scope,
      note: v.note,
    });
    modal.success({
      title: '规则版本已创建',
      content: `一级 ${v.level1Percent}% + 二级 ${v.level2Percent}%（合计 ${v.level1Percent + v.level2Percent}%）；仅对生效时间之后的新订单生效。`,
    });
    setOpen(false);
    form.resetFields();
    load();
  };

  return (
    <div>
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 12 }}
        message="分佣规则带版本与生效时间：修改只作用于约定的新订单，历史订单按下单时的规则版本计佣。一级 + 二级 = 分账总比例（上限 10%）。锁客期在「系统配置」页独立设置。"
      />
      <Button type="primary" style={{ marginBottom: 12 }} onClick={() => setOpen(true)}>
        新建规则版本
      </Button>
      <Table
        rowKey="id"
        size="small"
        dataSource={rows}
        pagination={false}
        columns={[
          { title: '版本', dataIndex: 'id' },
          { title: '一级', render: (_: any, r: any) => `${(r.level1_bps / 100).toFixed(0)}%` },
          { title: '二级', render: (_: any, r: any) => `${(r.level2_bps / 100).toFixed(0)}%` },
          { title: '等待期（天）', dataIndex: 'waiting_days' },
          { title: '计佣范围', render: (_: any, r: any) => JSON.parse(r.scope || '[]').join('、') },
          { title: '生效时间', render: (_: any, r: any) => ts2str(r.effective_from) },
          { title: '说明', dataIndex: 'note' },
          { title: '创建人', dataIndex: 'created_by' },
        ]}
      />

      <Modal title="新建规则版本" open={open} onCancel={() => setOpen(false)} onOk={create} destroyOnClose>
        <Form form={form} layout="vertical">
          <Form.Item name="level1Percent" label="一级分佣比例（%）（直接邀请人）" initialValue={7} rules={[{ required: true }]}>
            <InputNumber min={0} max={50} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="level2Percent" label="二级分佣比例（%）（邀请人的邀请人）" initialValue={3} rules={[{ required: true }]}>
            <InputNumber min={0} max={50} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="waitingDays" label="结算等待期（天）" initialValue={7}>
            <InputNumber min={0} max={90} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="scope" label="计佣范围" initialValue={['base', 'membership']}>
            <Select mode="multiple" options={[
              { label: '单景区导览 base', value: 'base' },
              { label: '全国会员 membership', value: 'membership' },
              { label: '主题讲解 theme', value: 'theme' },
            ]} />
          </Form.Item>
          <Form.Item name="note" label="说明">
            <Input placeholder="如：调整 2027 年分佣比例" />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
