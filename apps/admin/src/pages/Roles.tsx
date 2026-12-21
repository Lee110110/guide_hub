import { useEffect, useState } from 'react';
import { Table, Button, Modal, Form, Input, App as AntApp, Tag, Popconfirm, Select, Alert } from 'antd';
import { api } from '../api';

// 角色管理：自定义角色实体（名称/层级/说明）——比例在【规则管理】中分配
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
        description: v.description,
      };
      setOpen(false);
      form.resetFields();
      if (editingName) {
        await api('PATCH', `/api/admin/roles/${editingName}`, body);
        message.success('角色已更新');
      } else {
        await api('POST', '/api/admin/roles', body);
        message.success(`角色「${v.roleName}」已创建，请到【规则管理】为其分配分佣比例`);
      }
      setEditingName(null);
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
    form.setFieldsValue({ tier: 'l2' });
    setOpen(true);
  };

  const openEdit = (r: any) => {
    setEditingName(r.role_name);
    form.setFieldsValue({
      roleName: r.role_name,
      tier: r.tier,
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

  return (
    <div>
      <Alert
        type="info" showIcon style={{ marginBottom: 12 }}
        message="此处维护角色实体（名称、层级、说明）。角色创建后，请到【规则管理】为其分配一级/二级分佣比例、计佣范围。比例为 0 或未分配的角色不产生佣金。"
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
          { title: '层级', dataIndex: 'tier', width: 90, render: (t: string) => t === 'l1' ? <Tag color="purple">一级</Tag> : <Tag>二级</Tag> },
          {
            title: '一级比例', width: 100,
            render: (_: any, r: any) =>
              r.level1_bps > 0
                ? `${(r.level1_bps / 100).toFixed(0)}%`
                : <Tag color="red">未分配</Tag>,
          },
          {
            title: '二级比例', width: 100,
            render: (_: any, r: any) =>
              r.level2_bps > 0
                ? `${(r.level2_bps / 100).toFixed(0)}%`
                : <Tag color="red">未分配</Tag>,
          },
          { title: '说明', dataIndex: 'description', ellipsis: true },
          {
            title: '规则状态', dataIndex: 'status', width: 90,
            render: (s: string) => s === 'active' ? <Tag color="green">启用</Tag> : <Tag>停用</Tag>,
          },
          {
            title: '操作', width: 130,
            render: (_: any, r: any) => (
              <>
                <Button size="small" onClick={() => openEdit(r)} style={{ marginRight: 4 }}>编辑</Button>
                <Popconfirm title="确认删除该角色？" onConfirm={() => deleteRole(r)}>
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
          <Form.Item name="description" label="说明">
            <Input placeholder="如：金牌导游专属角色" />
          </Form.Item>
          <div style={{ color: '#999', fontSize: 12 }}>
            分佣比例、计佣范围请创建后到【规则管理】中分配。
          </div>
        </Form>
      </Modal>
    </div>
  );
}
