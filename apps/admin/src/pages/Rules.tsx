import { useEffect, useState } from 'react';
import { Table, Button, Modal, Form, InputNumber, Select, Input, App as AntApp, Alert, Tag, Popconfirm } from 'antd';
import { api } from '../api';

// 规则管理：费率实体（标题、一级/二级分佣比例、计佣范围、说明）——绑定给角色后生效
export default function RulesPage() {
  const [rows, setRows] = useState<any[]>([]);
  const [roles, setRoles] = useState<any[]>([]);
  const [open, setOpen] = useState(false);
  const [bindOpen, setBindOpen] = useState(false);
  const [bindingRule, setBindingRule] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form] = Form.useForm();
  const [bindForm] = Form.useForm();
  const { message } = AntApp.useApp();

  const load = async () => {
    setRows(await api('GET', '/api/admin/rules'));
    setRoles(await api('GET', '/api/admin/roles'));
  };
  useEffect(() => { load(); }, []);

  const submit = async () => {
    if (loading) return;
    setLoading(true);
    try {
      const v = await form.validateFields();
      const body = {
        title: v.title,
        level1Bps: Math.round(v.level1Percent * 100),
        level2Bps: Math.round(v.level2Percent * 100),
        scope: v.scope,
        description: v.description,
      };
      let ruleId = editingId;
      if (editingId) {
        await api('PATCH', `/api/admin/rules/${editingId}`, body);
        message.success('规则已更新，绑定了该规则的角色新订单起生效');
      } else {
        const created = await api('POST', '/api/admin/rules', body);
        ruleId = created.id;
      }
      // 选择的角色 → 绑定该规则
      if (v.roleNames?.length) {
        await api('POST', `/api/admin/rules/${ruleId}/bind`, { roleNames: v.roleNames });
        message.success(`规则「${v.title}」已创建并绑定到 ${v.roleNames.length} 个角色`);
      } else if (!editingId) {
        message.success(`规则「${v.title}」已创建（未绑定角色，可在列表中绑定）`);
      }
      setOpen(false);
      setEditingId(null);
      await load();
    } catch (e: any) {
      setOpen(true);
      message.error(e.message);
    } finally {
      setLoading(false);
    }
  };

  const openCreate = () => {
    setEditingId(null);
    form.resetFields();
    form.setFieldsValue({ level1Percent: 7, level2Percent: 3, scope: ['base', 'membership'], roleNames: [] });
    setOpen(true);
  };

  const openEdit = (r: any) => {
    setEditingId(r.id);
    form.setFieldsValue({
      title: r.title,
      level1Percent: r.level1_bps / 100,
      level2Percent: r.level2_bps / 100,
      scope: JSON.parse(r.scope || '[]'),
      description: r.description,
      roleNames: (r.bound_roles || '').split(',').filter(Boolean),
    });
    setOpen(true);
  };

  const toggleStatus = async (r: any) => {
    const newStatus = r.status === 'active' ? 'inactive' : 'active';
    try {
      await api('PATCH', `/api/admin/rules/${r.id}`, { status: newStatus });
      message.success(newStatus === 'active' ? '规则已启用' : '规则已停用（绑定角色不再计佣）');
      load();
    } catch (e: any) {
      message.error(e.message);
    }
  };

  const deleteRule = async (r: any) => {
    try {
      await api('DELETE', `/api/admin/rules/${r.id}`);
      message.success('已删除');
      load();
    } catch (e: any) {
      message.error(e.message);
    }
  };

  const openBind = (r: any) => {
    setBindingRule(r);
    bindForm.setFieldsValue({ roleNames: (r.bound_roles || '').split(',').filter(Boolean) });
    setBindOpen(true);
  };

  const bind = async () => {
    const v = await bindForm.validateFields();
    try {
      await api('POST', `/api/admin/rules/${bindingRule.id}/bind`, { roleNames: v.roleNames ?? [] });
      message.success('绑定已更新');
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
        message="规则 = 费率配置（标题、一级/二级分佣比例、计佣范围）。规则绑定到角色后，该角色下的用户按此比例计佣；同一条规则可复用于多个角色（新建或编辑时选择，也可在列表中「绑定角色」）。修改比例后新订单生效，历史佣金不变。"
      />
      <Button type="primary" style={{ marginBottom: 12 }} onClick={openCreate}>
        新建规则
      </Button>
      <Table
        rowKey="id"
        size="small"
        dataSource={rows}
        pagination={false}
        columns={[
          { title: '标题', dataIndex: 'title', render: (v: string) => <Tag color="geekblue">{v}</Tag> },
          { title: '一级分佣比例', width: 120, render: (_: any, r: any) => `${(r.level1_bps / 100).toFixed(2)}%` },
          { title: '二级分佣比例', width: 120, render: (_: any, r: any) => `${(r.level2_bps / 100).toFixed(2)}%` },
          { title: '计佣范围', width: 180, render: (_: any, r: any) => JSON.parse(r.scope || '[]').join('、') || <Tag color="red">空</Tag> },
          { title: '绑定的角色', width: 160, render: (_: any, r: any) => (r.bound_roles ? <Tag>{r.bound_roles}</Tag> : <Tag color="orange">未绑定</Tag>) },
          { title: '说明', dataIndex: 'description', ellipsis: true },
          { title: '状态', dataIndex: 'status', width: 80, render: (s: string) => s === 'active' ? <Tag color="green">启用</Tag> : <Tag>停用</Tag> },
          {
            title: '操作', width: 250,
            render: (_: any, r: any) => (
              <>
                <Button size="small" type="primary" onClick={() => openBind(r)} style={{ marginRight: 4 }}>绑定角色</Button>
                <Button size="small" onClick={() => openEdit(r)} style={{ marginRight: 4 }}>编辑</Button>
                <Button size="small" onClick={() => toggleStatus(r)} style={{ marginRight: 4 }}>
                  {r.status === 'active' ? '停用' : '启用'}
                </Button>
                <Popconfirm title="确认删除该规则？" onConfirm={() => deleteRule(r)}>
                  <Button size="small" danger>删除</Button>
                </Popconfirm>
              </>
            ),
          },
        ]}
      />

      <Modal
        title={editingId ? `编辑规则「${form.getFieldValue('title') ?? ''}」` : '新建规则'}
        open={open}
        onCancel={() => { setOpen(false); setEditingId(null); }}
        onOk={submit}
        confirmLoading={loading}
        okButtonProps={{ disabled: loading }}
        destroyOnClose
      >
        <Form form={form} layout="vertical">
          <Form.Item name="title" label="规则标题" rules={[{ required: true }]}>
            <Input placeholder="如：金牌比例、双11促销" />
          </Form.Item>
          <Form.Item
            name="level1Percent"
            label="一级分佣比例（%）——用户作为直接归属人（买家扫其物料码）时"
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
            <Input placeholder="如：金牌身份专属费率" />
          </Form.Item>
          <Form.Item name="roleNames" label="绑定角色（可选，可多选；保存后即生效）">
            <Select
              mode="multiple"
              placeholder="选择要绑定此规则的角色"
              options={roles.map((r: any) => ({ value: r.role_name, label: r.role_name }))}
            />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={`绑定角色：规则「${bindingRule?.title ?? ''}」`}
        open={bindOpen}
        onCancel={() => setBindOpen(false)}
        onOk={bind}
        destroyOnClose
      >
        <Form form={bindForm} layout="vertical">
          <Form.Item name="roleNames" label="选择绑定该规则的角色（可多选；不在列表中的角色将解绑）">
            <Select
              mode="multiple"
              placeholder="选择角色"
              options={roles.map((r: any) => ({ value: r.role_name, label: r.role_name }))}
            />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
