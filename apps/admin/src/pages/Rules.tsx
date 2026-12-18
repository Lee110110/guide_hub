import { useEffect, useState } from 'react';
import { Table, Button, Modal, Form, InputNumber, Select, Input, App as AntApp, Tag, Alert, Card, Space } from 'antd';
import { api, ts2str } from '../api';

export default function RulesPage() {
  const [rows, setRows] = useState<any[]>([]);
  const [open, setOpen] = useState(false);
  const [lockInDays, setLockInDays] = useState<number | null>(90);
  const [lockInInput, setLockInInput] = useState<string>('90');
  const [savingLockIn, setSavingLockIn] = useState(false);
  const [form] = Form.useForm();
  const { modal, message } = AntApp.useApp();

  const load = async () => {
    setRows(await api('GET', '/api/admin/rules'));
    const s = await api('GET', '/api/admin/settings');
    setLockInDays(s.lockInDays);
    setLockInInput(s.lockInDays == null ? 'permanent' : String(s.lockInDays));
  };
  useEffect(() => {
    load();
  }, []);

  const saveLockIn = async () => {
    setSavingLockIn(true);
    try {
      const v = lockInInput.trim();
      await api('PUT', '/api/admin/settings/lock-in-days', { value: v === 'permanent' ? 'permanent' : v });
      message.success('锁客期已保存（全局生效，不区分商品类型）');
      load();
    } catch (e: any) {
      message.error(e.message);
    } finally {
      setSavingLockIn(false);
    }
  };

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
      {/* 全局锁客期（独立于规则版本） */}
      <Card
        title="全局锁客期（独立配置）"
        size="small"
        style={{ marginBottom: 16 }}
        extra={<Tag color={lockInDays == null ? 'green' : 'blue'}>{lockInDays == null ? '永久' : `${lockInDays} 天`}</Tag>}
      >
        <Space>
          <InputNumber
            min={1}
            max={3650}
            value={lockInDays ?? undefined}
            placeholder="永久"
            style={{ width: 120 }}
            onChange={(v) => setLockInInput(v == null ? 'permanent' : String(v))}
          />
          <Button onClick={() => setLockInInput('permanent')}>永久</Button>
          <Button type="primary" loading={savingLockIn} onClick={saveLockIn}>
            保存
          </Button>
        </Space>
        <div style={{ color: '#999', fontSize: 12, marginTop: 8, lineHeight: 1.6 }}>
          游客绑定后 N 天内（含）的订单参与分佣（首购+复购），期满后该游客新订单不再计佣。
          <br />
          锁客期是全局业务政策，不区分商品类型、不随规则版本变更——修改后立即对<strong>所有未过期绑定</strong>生效。
        </div>
      </Card>

      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 12 }}
        message="分佣规则带版本与生效时间：修改只作用于约定的新订单，历史订单按下单时的规则版本计佣。一级 + 二级 = 分账总比例（上限 10%）。锁客期在上方独立配置，不在此处设置。"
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
