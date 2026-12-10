import { useEffect, useState } from 'react';
import { Table, Button, Modal, Form, InputNumber, Select, Input, App as AntApp, Tag, Alert } from 'antd';
import { api, ts2str } from '../api';

export default function RulesPage() {
  const [rows, setRows] = useState<any[]>([]);
  const [guides, setGuides] = useState<any[]>([]);
  const [open, setOpen] = useState(false);
  const [form] = Form.useForm();
  const { modal, message } = AntApp.useApp();

  const load = async () => setRows(await api('GET', '/api/admin/rules'));
  useEffect(() => {
    load();
    api('GET', '/api/admin/guides').then(setGuides).catch(() => {});
  }, []);

  const create = async () => {
    const v = await form.validateFields();
    await api('POST', '/api/admin/rules', {
      rateBps: v.ratePercent * 100,
      waitingDays: v.waitingDays,
      attributeDays: v.attributeDays ?? undefined, // 清空/未填 = 永久计佣
      scope: v.scope,
      note: v.note,
      guideId: v.guideId ?? undefined, // 不选 = 全局默认
    });
    modal.success({
      title: '规则版本已创建',
      content: v.guideId
        ? '该规则为所选导游的专属规则，计佣时优先于全局默认规则；仅对其生效时间之后的新订单生效。'
        : '该规则为全局默认规则；仅对生效时间之后的新订单生效。',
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
        message="规则带版本与生效时间：修改只作用于约定的新订单，历史订单按下单时的规则版本计佣，不会被覆盖。计佣时先查导游专属规则，无专属则用全局默认。"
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
          {
            title: '适用范围',
            render: (_: any, r: any) =>
              r.guide_id ? (
                <Tag color="orange">{r.guide_no} {r.guide_name}（专属）</Tag>
              ) : (
                <Tag color="green">全局默认</Tag>
              ),
          },
          { title: '比例', render: (_: any, r: any) => `${(r.rate_bps / 100).toFixed(0)}%` },
          { title: '等待期（天）', dataIndex: 'waiting_days' },
          { title: '锁客期', render: (_: any, r: any) => (r.attribute_days == null ? '永久' : `${r.attribute_days} 天`) },
          { title: '计佣范围', render: (_: any, r: any) => JSON.parse(r.scope || '[]').join('、') },
          { title: '生效时间', render: (_: any, r: any) => ts2str(r.effective_from) },
          { title: '说明', dataIndex: 'note' },
          { title: '创建人', dataIndex: 'created_by' },
        ]}
      />

      <Modal title="新建规则版本" open={open} onCancel={() => setOpen(false)} onOk={create} destroyOnClose>
        <Form form={form} layout="vertical">
          <Form.Item name="guideId" label="适用导游" extra="不选 = 全局默认规则；选某位导游 = 其专属规则（计佣优先于全局）">
            <Select
              allowClear
              placeholder="全局默认（未指定导游时使用）"
              showSearch
              optionFilterProp="label"
              options={guides.map((g) => ({ label: `${g.guide_no} ${g.display_name}`, value: g.id }))}
            />
          </Form.Item>
          <Form.Item name="ratePercent" label="推广佣金比例（%）" initialValue={30} rules={[{ required: true }]}>
            <InputNumber min={0} max={100} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="waitingDays" label="结算等待期（天）" initialValue={7}>
            <InputNumber min={0} max={90} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item
            name="attributeDays"
            label="计佣锁客期（天）"
            initialValue={90}
            extra="游客绑定后 N 天内（含）的订单计佣（首购+复购），期满后该游客新订单不再计佣；清空 = 永久计佣。专属规则未填时继承全局默认"
          >
            <InputNumber min={1} max={3650} style={{ width: '100%' }} placeholder="清空 = 永久计佣" />
          </Form.Item>
          <Form.Item name="scope" label="计佣范围" initialValue={['base', 'membership']}>
            <Select mode="multiple" options={[
              { label: '单景区导览 base', value: 'base' },
              { label: '全国会员 membership', value: 'membership' },
              { label: '主题讲解 theme', value: 'theme' },
            ]} />
          </Form.Item>
          <Form.Item name="note" label="说明">
            <Input placeholder="如：G0001 张伟 2027 年签约专属比例" />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
