import { useEffect, useState } from 'react';
import { Table, Button, Modal, Form, InputNumber, Select, Input, App as AntApp, Alert, Tag, Popconfirm } from 'antd';
import { api } from '../api';

// 规则管理：为角色分配一级/二级分佣比例、计佣范围、启停
export default function RulesPage() {
  const [rows, setRows] = useState<any[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [editingName, setEditingName] = useState<string | null>(null);
  const [form] = Form.useForm();
  const { message } = AntApp.useApp();

  const load = async () => setRows(await api('GET', '/api/admin/roles'));
  useEffect(() => { load(); }, []);

  const submit = async () => {
    if (loading) return;
    setLoading(true);
    try {
      const v = await form.validateFields();
      const body = {
        level1Bps: Math.round(v.level1Percent * 100),
        level2Bps: Math.round(v.level2Percent * 100),
        scope: v.scope,
        description: v.description,
      };
      setOpen(false);
      await api('PATCH', `/api/admin/roles/${editingName}`, body);
      message.success(`角色「${editingName}」的规则已保存`);
      await load();
    } catch (e: any) {
      setOpen(true);
      message.error(e.message);
    } finally {
      setLoading(false);
    }
  };

  const openEdit = (r: any) => {
    setEditingName(r.role_name);
    form.setFieldsValue({
      level1Percent: r.level1_bps / 100,
      level2Percent: r.level2_bps / 100,
      scope: JSON.parse(r.scope || '[]'),
      description: r.description,
    });
    setOpen(true);
  };

  const toggleStatus = async (r: any) => {
    const newStatus = r.status === 'active' ? 'inactive' : 'active';
    try {
      await api('PATCH', `/api/admin/roles/${r.role_name}`, { status: newStatus });
      message.success(newStatus === 'active' ? '规则已启用' : '规则已停用');
      load();
    } catch (e: any) {
      message.error(e.message);
    }
  };

  return (
    <div>
      <Alert
        type="info" showIcon style={{ marginBottom: 12 }}
        message="规则 = 角色的费率配置：一级比例（作为直接归属人）、二级比例（下线产生购买时）、计佣范围（商品类型）。角色在【角色管理】中创建；每条佣金按受益人角色的规则独立计算。比例变更后新订单生效，历史佣金不变。"
      />
      <Table
        rowKey="role_name"
        size="small"
        dataSource={rows}
        pagination={false}
        columns={[
          { title: '角色名', dataIndex: 'role_name', render: (v: string) => <Tag color="blue">{v}</Tag> },
          { title: '层级', dataIndex: 'tier', width: 90, render: (t: string) => t === 'l1' ? <Tag color="purple">一级</Tag> : <Tag>二级</Tag> },
          {
            title: '一级分佣比例', width: 120,
            render: (_: any, r: any) =>
              r.level1_bps > 0 ? `${(r.level1_bps / 100).toFixed(2)}%` : <Tag color="red">未分配</Tag>,
          },
          {
            title: '二级分佣比例', width: 120,
            render: (_: any, r: any) =>
              r.level2_bps > 0 ? `${(r.level2_bps / 100).toFixed(2)}%` : <Tag color="red">未分配</Tag>,
          },
          { title: '计佣范围', width: 180, render: (_: any, r: any) => JSON.parse(r.scope || '[]').join('、') || <Tag color="red">空</Tag> },
          { title: '说明', dataIndex: 'description', ellipsis: true },
          {
            title: '状态', dataIndex: 'status', width: 80,
            render: (s: string) => s === 'active' ? <Tag color="green">启用</Tag> : <Tag>停用</Tag>,
          },
          {
            title: '操作', width: 180,
            render: (_: any, r: any) => (
              <>
                <Button size="small" type="primary" onClick={() => openEdit(r)} style={{ marginRight: 4 }}>分配比例</Button>
                <Button size="small" onClick={() => toggleStatus(r)} style={{ marginRight: 4 }}>
                  {r.status === 'active' ? '停用' : '启用'}
                </Button>
                <Popconfirm title="确认删除该角色及其规则？" onConfirm={async () => {
                  try {
                    await api('DELETE', `/api/admin/roles/${r.role_name}`);
                    message.success('已删除');
                    load();
                  } catch (e: any) { message.error(e.message); }
                }}>
                  <Button size="small" danger>删除</Button>
                </Popconfirm>
              </>
            ),
          },
        ]}
      />

      <Modal
        title={`分配规则：角色「${editingName ?? ''}」`}
        open={open}
        onCancel={() => setOpen(false)}
        onOk={submit}
        confirmLoading={loading}
        okButtonProps={{ disabled: loading }}
        destroyOnClose
      >
        <Form form={form} layout="vertical">
          <Form.Item
            name="level1Percent"
            label="一级分佣比例（%）——该角色用户作为直接归属人（买家扫其物料码）时"
            rules={[{ required: true }, { type: 'number', min: 0, max: 50 }]}
          >
            <InputNumber min={0} max={50} style={{ width: '100%' }} placeholder="如 10" />
          </Form.Item>
          <Form.Item
            name="level2Percent"
            label="二级分佣比例（%）——其下线锁客产生购买时"
            rules={[{ required: true }, { type: 'number', min: 0, max: 50 }]}
          >
            <InputNumber min={0} max={50} style={{ width: '100%' }} placeholder="如 5" />
          </Form.Item>
          <Form.Item name="scope" label="计佣范围（商品类型）" rules={[{ required: true }]}>
            <Select mode="multiple" options={[
              { label: '单景区导览 base', value: 'base' },
              { label: '全国会员 membership', value: 'membership' },
              { label: '主题讲解 theme', value: 'theme' },
            ]} />
          </Form.Item>
          <Form.Item name="description" label="说明">
            <Input placeholder="如：金牌导游专属比例" />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
