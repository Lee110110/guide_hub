import { useEffect, useState } from 'react';
import { Table, Button, Modal, Form, InputNumber, Select, Input, App as AntApp, Alert, Tag, Popconfirm, Switch } from 'antd';
import { api, ts2str } from '../api';

export default function RulesPage() {
  const [rows, setRows] = useState<any[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form] = Form.useForm();
  const { modal, message } = AntApp.useApp();

  const load = async () => setRows(await api('GET', '/api/admin/rules'));
  useEffect(() => {
    load();
  }, []);

  const submit = async () => {
    if (loading) return;
    setLoading(true);
    try {
      const v = await form.validateFields();
      const body = {
        level1Bps: v.level1Percent * 100,
        level2Bps: v.level2Percent * 100,
        waitingDays: v.waitingDays,
        scope: v.scope,
        note: v.note,
        status: v.status ? 'active' : 'inactive',
      };
      setOpen(false);
      form.resetFields();
      setEditingId(null);
      if (editingId) {
        await api('PATCH', `/api/admin/rules/${editingId}`, body);
        message.success('规则版本已更新');
      } else {
        await api('POST', '/api/admin/rules', body);
        message.success(`规则已创建：一级 ${v.level1Percent}% + 二级 ${v.level2Percent}%（合计 ${v.level1Percent + v.level2Percent}%）`);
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
    setEditingId(null);
    form.resetFields();
    form.setFieldsValue({ level1Percent: 7, level2Percent: 3, waitingDays: 7, scope: ['base', 'membership'], status: true });
    setOpen(true);
  };

  const openEdit = (r: any) => {
    setEditingId(r.id);
    form.setFieldsValue({
      level1Percent: r.level1_bps / 100,
      level2Percent: r.level2_bps / 100,
      waitingDays: r.waiting_days,
      scope: JSON.parse(r.scope || '[]'),
      note: r.note,
      status: r.status === 'active',
    });
    setOpen(true);
  };

  const toggleStatus = async (r: any) => {
    const newStatus = r.status === 'active' ? 'inactive' : 'active';
    try {
      await api('PATCH', `/api/admin/rules/${r.id}`, { status: newStatus });
      message.success(newStatus === 'active' ? '已启用' : '已停用（不再对新订单生效）');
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

  // 当前生效的规则 ID（status=active 且 effective_from <= now，取最新）
  const currentRuleId = rows
    .filter((r: any) => r.status === 'active' && r.effective_from <= Date.now())
    .sort((a: any, b: any) => b.effective_from - a.effective_from)?.[0]?.id;

  return (
    <div>
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 12 }}
        message="分佣规则带版本与生效时间：修改只作用于约定的新订单，历史订单按下单时的规则版本计佣。一级 + 二级 = 分账总比例（上限 10%）。锁客期在「系统配置」页独立设置。已被佣金引用的版本不可删除（可停用）。"
      />
      <Button type="primary" style={{ marginBottom: 12 }} onClick={openCreate}>
        新建规则版本
      </Button>
      <Table
        rowKey="id"
        size="small"
        dataSource={rows}
        pagination={false}
        columns={[
          { title: '版本', dataIndex: 'id', width: 55 },
          {
            title: '状态',
            width: 80,
            render: (_: any, r: any) => {
              if (r.id === currentRuleId) return <Tag color="green">生效中</Tag>;
              if (r.status === 'inactive') return <Tag color="default">已停用</Tag>;
              if (r.effective_from > Date.now()) return <Tag color="orange">待生效</Tag>;
              return <Tag>已生效</Tag>;
            },
          },
          { title: '一级', render: (_: any, r: any) => `${(r.level1_bps / 100).toFixed(0)}%`, width: 55 },
          { title: '二级', render: (_: any, r: any) => `${(r.level2_bps / 100).toFixed(0)}%`, width: 55 },
          { title: '等待期', render: (_: any, r: any) => `${r.waiting_days} 天`, width: 65 },
          { title: '计佣范围', render: (_: any, r: any) => JSON.parse(r.scope || '[]').join('、') },
          { title: '生效时间', render: (_: any, r: any) => ts2str(r.effective_from), width: 150 },
          { title: '说明', dataIndex: 'note', ellipsis: true },
          { title: '创建人', dataIndex: 'created_by', width: 70 },
          {
            title: '操作',
            width: 200,
            render: (_: any, r: any) => (
              <>
                <Button size="small" onClick={() => openEdit(r)} style={{ marginRight: 4 }}>
                  编辑
                </Button>
                <Button
                  size="small"
                  type={r.status === 'active' ? 'dashed' : 'link'}
                  onClick={() => toggleStatus(r)}
                  style={{ marginRight: 4 }}
                >
                  {r.status === 'active' ? '停用' : '启用'}
                </Button>
                <Popconfirm
                  title="确认删除此规则版本？"
                  description={r.id === currentRuleId ? '⚠ 当前生效中的规则，删除后系统将无可用规则！' : '仅未被佣金引用的版本可删除。'}
                  onConfirm={() => deleteRule(r)}
                >
                  <Button size="small" danger>
                    删除
                  </Button>
                </Popconfirm>
              </>
            ),
          },
        ]}
      />

      <Modal
        title={editingId ? `编辑规则版本 #${editingId}` : '新建规则版本'}
        open={open}
        onCancel={() => {
          setOpen(false);
          setEditingId(null);
        }}
        onOk={submit}
        confirmLoading={loading}
        okButtonProps={{ disabled: loading }}
        destroyOnClose
      >
        <Form form={form} layout="vertical">
          <Form.Item name="level1Percent" label="一级分佣比例（%）（直接邀请人）" rules={[{ required: true }]}>
            <InputNumber min={0} max={50} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="level2Percent" label="二级分佣比例（%）（邀请人的邀请人）" rules={[{ required: true }]}>
            <InputNumber min={0} max={50} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="waitingDays" label="结算等待期（天）">
            <InputNumber min={0} max={90} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="scope" label="计佣范围">
            <Select mode="multiple" options={[
              { label: '单景区导览 base', value: 'base' },
              { label: '全国会员 membership', value: 'membership' },
              { label: '主题讲解 theme', value: 'theme' },
            ]} />
          </Form.Item>
          <Form.Item name="status" label="是否生效" valuePropName="checked" initialValue={true}
            extra="启用 = 参与规则解析（对新订单生效）；停用 = 仅保留历史记录，不影响新订单"
          >
            <Switch checkedChildren="生效" unCheckedChildren="停用" />
          </Form.Item>
          <Form.Item name="note" label="说明">
            <Input placeholder="如：调整 2027 年分佣比例" />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
