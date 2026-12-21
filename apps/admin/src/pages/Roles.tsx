import { useEffect, useState } from 'react';
import { Table, Button, Modal, Form, InputNumber, Input, App as AntApp, Tag, Popconfirm, Select, Alert } from 'antd';
import { api, ts2str } from '../api';

// 角色管理：自定义角色名 → L1/L2 比例
export default function RolesPage() {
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
        roleName: v.roleName,
        tier: v.tier,
        level1Bps: v.level1Percent * 100,
        level2Bps: v.level2Percent * 100,
        scope: v.scope,
        description: v.description,
      };
      setOpen(false);
      form.resetFields();
      setEditingName(null);
      if (editingName) {
        await api('PATCH', `/api/admin/roles/${editingName}`, body);
        message.success('角色已更新');
      } else {
        await api('POST', '/api/admin/roles', body);
        message.success(`角色「${v.roleName}」已创建`);
      }
      await load();
    } catch (e: any) {
      setOpen(true);
      message.error(e.message);
    } finally {
      setLoading(false);
    }
  };

  const openCreate = () => {
    setEditingName(null);
    form.resetFields();
    form.setFieldsValue({ tier: 'l2', level1Percent: 5, level2Percent: 2, scope: ['base', 'membership'] });
    setOpen(true);
  };

  const openEdit = (r: any) => {
    setEditingName(r.role_name);
    form.setFieldsValue({
      roleName: r.role_name,
      tier: r.tier,
      level1Percent: r.level1_bps / 100,
      level2Percent: r.level2_bps / 100,
      scope: JSON.parse(r.scope || '[]'),
      description: r.description,
    });
    setOpen(true);
  };

  const deleteRole = async (r: any) => {
    try {
      await api('DELETE', `/api/admin/roles/${r.role_name}`);
      message.success('已删除');
      load();
    } catch (e: any) {
      message.error(e.message);
    }
  };

  const toggleStatus = async (r: any) => {
    const newStatus = r.status === 'active' ? 'inactive' : 'active';
    try {
      await api('PATCH', `/api/admin/roles/${r.role_name}`, { status: newStatus });
      message.success(newStatus === 'active' ? '已启用' : '已停用');
      load();
    } catch (e: any) {
      message.error(e.message);
    }
  };

  return (
    <div>
      <Alert
        type="info" showIcon style={{ marginBottom: 12 }}
        message="角色决定分佣比例：一级和二级分佣用户各自分配角色，每条佣金按受益人角色独立取 L1/L2 比例。"
      />
      <Button type="primary" style={{ marginBottom: 12 }} onClick={openCreate}>
        新建角色
      </Button>
      <Table
        rowKey="role_name"
        size="small"
        dataSource={rows}
        pagination={false}
        columns={[
          { title: '角色名', dataIndex: 'role_name', render: (v: string) => <Tag color="blue">{v}</Tag> },
          { title: '层级', dataIndex: 'tier', render: (t: string) => t === 'l1' ? <Tag color="purple">一级</Tag> : <Tag>二级</Tag> },
          { title: '一级比例', render: (_: any, r: any) => `${(r.level1_bps / 100).toFixed(0)}%` },
          { title: '二级比例', render: (_: any, r: any) => `${(r.level2_bps / 100).toFixed(0)}%` },
          { title: '计佣范围', render: (_: any, r: any) => JSON.parse(r.scope || '[]').join('、') },
          { title: '说明', dataIndex: 'description', ellipsis: true },
          {
            title: '状态', dataIndex: 'status',
            render: (s: string) => s === 'active' ? <Tag color="green">启用</Tag> : <Tag>停用</Tag>,
          },
          {
            title: '操作', width: 180,
            render: (_: any, r: any) => (
              <>
                <Button size="small" onClick={() => openEdit(r)} style={{ marginRight: 4 }}>编辑</Button>
                <Button size="small" onClick={() => toggleStatus(r)} style={{ marginRight: 4 }}>
                  {r.status === 'active' ? '停用' : '启用'}
                </Button>
                <Popconfirm title="确认删除？" onConfirm={() => deleteRole(r)}>
                  <Button size="small" danger>删除</Button>
                </Popconfirm>
              </>
            ),
          },
        ]}
      />

      <Modal
        title={editingName ? `编辑角色「${editingName}」` : '新建角色'}
        open={open}
        onCancel={() => { setOpen(false); setEditingName(null); }}
        onOk={submit}
        confirmLoading={loading}
        okButtonProps={{ disabled: loading }}
        destroyOnClose
      >
        <Form form={form} layout="vertical">
          <Form.Item name="roleName" label="角色名（英文标识，如 l1_gold）" rules={[{ required: true }]}>
            <Input disabled={!!editingName} placeholder="如 l1_gold、l2_vip" />
          </Form.Item>
          <Form.Item name="tier" label="层级" rules={[{ required: true }]}>
            <Select disabled={!!editingName} options={[
              { label: '一级分佣用户', value: 'l1' },
              { label: '二级分佣用户', value: 'l2' },
            ]} />
          </Form.Item>
          <Form.Item name="level1Percent" label="一级分佣比例（%）（作为直接归属人时）" rules={[{ required: true }]}>
            <InputNumber min={0} max={50} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="level2Percent" label="二级分佣比例（%）（下线产生购买时）" rules={[{ required: true }]}>
            <InputNumber min={0} max={50} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="scope" label="计佣范围">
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
