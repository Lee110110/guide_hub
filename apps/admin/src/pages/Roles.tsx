import { useEffect, useState } from 'react';
import { Table, Button, Modal, Form, Input, App as AntApp, Tag, Popconfirm, Select, Alert } from 'antd';
import { api } from '../api';

// 角色管理：角色实体（名称、说明、绑定规则）——费率来自绑定的规则
export default function RolesPage() {
  const [rows, setRows] = useState<any[]>([]);
  const [rules, setRules] = useState<any[]>([]);
  const [open, setOpen] = useState(false);
  const [bindOpen, setBindOpen] = useState(false);
  const [bindingRole, setBindingRole] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [editingName, setEditingName] = useState<string | null>(null);
  const [form] = Form.useForm();
  const [bindForm] = Form.useForm();
  const { message } = AntApp.useApp();

  const load = async () => {
    setRows(await api('GET', '/api/admin/roles'));
    setRules(await api('GET', '/api/admin/rules'));
  };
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
        message.success(`角色「${v.roleName}」已创建，请绑定计佣规则`);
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

  const openBind = (r: any) => {
    setBindingRole(r);
    bindForm.setFieldsValue({ ruleId: r.rule_id ?? undefined });
    setBindOpen(true);
  };

  const bind = async () => {
    const v = await bindForm.validateFields();
    try {
      await api('PATCH', `/api/admin/roles/${bindingRole.role_name}`, { ruleId: v.ruleId ?? null });
      message.success('规则绑定已更新，新订单起按新规则计佣');
      setBindOpen(false);
      load();
    } catch (e: any) {
      message.error(e.message);
    }
  };

  return (
    <div>
      <Alert
        type="info" showIcon style={{ marginBottom: 12 }}
        message="角色是分佣用户的身份标签，本身不含比例——通过绑定「规则」获得一级/二级分佣比例。规则在【规则管理】中创建；同一规则可被多个角色复用。未绑定规则的角色不产生佣金。"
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
          {
            title: '绑定规则', width: 260,
            render: (_: any, r: any) =>
              r.rule_title ? (
                <span>
                  <Tag color="geekblue">{r.rule_title}</Tag>
                  <span style={{ color: '#666', fontSize: 12 }}>
                    一级 {(r.level1_bps / 100).toFixed(0)}% · 二级 {(r.level2_bps / 100).toFixed(0)}%
                  </span>
                </span>
              ) : (
                <Tag color="red">未绑定（不计佣）</Tag>
              ),
          },
          { title: '说明', dataIndex: 'description', ellipsis: true },
          {
            title: '状态', dataIndex: 'status', width: 80,
            render: (s: string) => s === 'active' ? <Tag color="green">启用</Tag> : <Tag>停用</Tag>,
          },
          {
            title: '操作', width: 210,
            render: (_: any, r: any) => (
              <>
                <Button size="small" type="primary" onClick={() => openBind(r)} style={{ marginRight: 4 }}>绑定规则</Button>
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
            创建后请点击列表中的「绑定规则」为其分配分佣比例。
          </div>
        </Form>
      </Modal>

      <Modal
        title={`绑定规则：角色「${bindingRole?.role_name ?? ''}」`}
        open={bindOpen}
        onCancel={() => setBindOpen(false)}
        onOk={bind}
        destroyOnClose
      >
        <Form form={bindForm} layout="vertical">
          <Form.Item name="ruleId" label="计佣规则">
            <Select
              allowClear
              placeholder="选择规则（清除 = 解绑，不计佣）"
              options={rules.map((x: any) => ({
                value: x.id,
                label: `${x.title}（一级 ${(x.level1_bps / 100).toFixed(0)}% · 二级 ${(x.level2_bps / 100).toFixed(0)}% · ${x.status === 'active' ? '启用' : '停用'}）`,
              }))}
            />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
