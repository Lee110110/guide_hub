import { useEffect, useState } from 'react';
import { Table, Button, Modal, Form, InputNumber, Select, Input, App as AntApp, Alert, Tag, Popconfirm } from 'antd';
import { api, ts2str } from '../api';

export default function RulesPage() {
  const [rows, setRows] = useState<any[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false); // 提交防重复
  const [editingId, setEditingId] = useState<number | null>(null); // null = 新建
  const [form] = Form.useForm();
  const { modal, message } = AntApp.useApp();

  const load = async () => setRows(await api('GET', '/api/admin/rules'));
  useEffect(() => {
    load();
  }, []);

  /** 提交（新建/编辑共用；loading 防连点重复提交） */
  const submit = async () => {
    if (loading) return; // 防重复
    setLoading(true);
    try {
      const v = await form.validateFields();
      const body = {
        level1Bps: v.level1Percent * 100,
        level2Bps: v.level2Percent * 100,
        waitingDays: v.waitingDays,
        scope: v.scope,
        note: v.note,
      };
      // 先关弹窗、重置表单——让用户立即看到列表刷新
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
      // 失败时恢复弹窗让用户修正
      setOpen(true);
      message.error(e.message);
    } finally {
      setLoading(false);
    }
  };

  /** 打开新建弹窗 */
  const openCreate = () => {
    setEditingId(null);
    form.resetFields();
    form.setFieldsValue({ level1Percent: 7, level2Percent: 3, waitingDays: 7, scope: ['base', 'membership'] });
    setOpen(true);
  };

  /** 打开编辑弹窗（回填当前值） */
  const openEdit = (r: any) => {
    setEditingId(r.id);
    form.setFieldsValue({
      level1Percent: r.level1_bps / 100,
      level2Percent: r.level2_bps / 100,
      waitingDays: r.waiting_days,
      scope: JSON.parse(r.scope || '[]'),
      note: r.note,
    });
    setOpen(true);
  };

  /** 使规则生效/失效（调整 effective_from） */
  const toggleEffective = async (r: any) => {
    const nowEffective = r.effective_from <= Date.now();
    const newFrom = nowEffective
      ? Date.now() + 365 * 86400000 // 失效：生效时间推到一年后
      : Date.now() - 1000;          // 生效：生效时间推到当前
    await api('PATCH', `/api/admin/rules/${r.id}`, { effectiveFrom: newFrom });
    message.success(newFrom > Date.now() ? '已失效（不再对新订单生效）' : '已生效');
    load();
  };

  const currentRuleId = rows.length > 0 ? rows.find((r: any) => r.effective_from <= Date.now())?.id : null;

  return (
    <div>
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 12 }}
        message="分佣规则带版本与生效时间：修改只作用于约定的新订单，历史订单按下单时的规则版本计佣。一级 + 二级 = 分账总比例（上限 10%）。锁客期在「系统配置」页独立设置。"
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
          { title: '版本', dataIndex: 'id', width: 60 },
          {
            title: '',
            width: 70,
            render: (_: any, r: any) =>
              r.id === currentRuleId ? <Tag color="green">生效中</Tag> : r.effective_from <= Date.now() ? <Tag>已生效</Tag> : <Tag color="orange">待生效</Tag>,
          },
          { title: '一级', render: (_: any, r: any) => `${(r.level1_bps / 100).toFixed(0)}%` },
          { title: '二级', render: (_: any, r: any) => `${(r.level2_bps / 100).toFixed(0)}%` },
          { title: '等待期（天）', dataIndex: 'waiting_days', width: 90 },
          { title: '计佣范围', render: (_: any, r: any) => JSON.parse(r.scope || '[]').join('、') },
          { title: '生效时间', render: (_: any, r: any) => ts2str(r.effective_from), width: 160 },
          { title: '说明', dataIndex: 'note', ellipsis: true },
          { title: '创建人', dataIndex: 'created_by', width: 80 },
          {
            title: '操作',
            width: 140,
            render: (_: any, r: any) => (
              <>
                <Button size="small" onClick={() => openEdit(r)} style={{ marginRight: 4 }}>
                  编辑
                </Button>
                <Popconfirm
                  title={r.effective_from <= Date.now() ? '使此规则失效？' : '使此规则生效？'}
                  onConfirm={() => toggleEffective(r)}
                >
                  <Button size="small" type={r.effective_from <= Date.now() ? 'dashed' : 'link'}>
                    {r.effective_from <= Date.now() ? '失效' : '生效'}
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
          <Form.Item name="note" label="说明">
            <Input placeholder="如：调整 2027 年分佣比例" />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
