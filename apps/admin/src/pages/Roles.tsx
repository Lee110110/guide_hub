import { useEffect, useState } from 'react';
import { Table, Button, Modal, Form, Input, App as AntApp, Tag, Popconfirm, Alert } from 'antd';
import { api } from '../api';

// 角色管理：角色实体（名称、说明）——费率规则在【规则管理】中创建并绑定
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
      const body = { roleName: v.roleName, description: v.description };
      setOpen(false);
      form.resetFields();
      if (editingName) {
        await api('PATCH', `/api/admin/roles/${editingName}`, body);
        message.success('角色已更新');
      } else {
        await api('POST', '/api/admin/roles', body);
        message.success(`角色「${v.roleName}」已创建；请在【规则管理】中新建或绑定规则`);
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
    setOpen(true);
  };

  const openEdit = (r: any) => {
    setEditingName(r.role_name);
    form.setFieldsValue({ roleName: r.role_name, description: r.description });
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
        message="角色是分佣用户的身份标签，分配给用户后获得计佣资格。角色本身不含比例——费率在【规则管理】中创建规则并绑定到角色；未绑定规则的角色不产生佣金。"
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
          { title: '说明', dataIndex: 'description', ellipsis: true },
          {
            title: '状态', dataIndex: 'status', width: 80,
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
          <Form.Item name="description" label="说明">
            <Input placeholder="如：金牌分销专属角色" />
          </Form.Item>
          <div style={{ color: '#999', fontSize: 12 }}>
            分佣比例请到【规则管理】新建规则时绑定，或在规则列表中「绑定角色」。
          </div>
        </Form>
      </Modal>
    </div>
  );
}
