import { useEffect, useState } from 'react';
import {
  Table, Button, Input, Select, Modal, Form, Tag, App as AntApp, Space, message as msg,
} from 'antd';
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import { api, fen2yuan, GUIDE_STATUS } from '../api';

export default function GuidesPage() {
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<string>();
  const [open, setOpen] = useState(false);
  const [form] = Form.useForm();
  const nav = useNavigate();
  const { modal } = AntApp.useApp();

  const load = async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (q) params.set('q', q);
      if (status) params.set('status', status);
      setRows(await api('GET', `/api/admin/guides?${params}`));
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    load();
  }, [status]);

  const create = async () => {
    const v = await form.validateFields();
    const r = await api('POST', '/api/admin/guides', {
      displayName: v.displayName,
      phone: v.phone,
      scenicAreas: (v.scenicAreas || '').split(/[,，\s]+/).filter(Boolean),
      operatorName: v.operatorName,
      username: v.username || undefined,
      platformUserId: v.platformUserId || undefined,
      note: v.note || undefined,
    });
    setOpen(false);
    form.resetFields();
    modal.success({
      title: `导游 ${r.guide.guide_no} 创建成功`,
      content: (
        <div>
          <p>
            登录账号：<b>{r.accountUsername}</b>
          </p>
          <p>
            初始密码：<b style={{ color: '#fa541c' }}>{r.initialPassword}</b>（仅本次展示，请告知导游）
          </p>
          <p>
            专属码：<b>{r.code}</b>
          </p>
        </div>
      ),
      okText: '知道了',
    });
    load();
  };

  return (
    <div>
      <div style={{ marginBottom: 12, display: 'flex', gap: 8 }}>
        <Input.Search
          placeholder="编号 / 展示名 / 手机号"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onSearch={load}
          style={{ width: 260 }}
          allowClear
        />
        <Select
          placeholder="合作状态"
          allowClear
          style={{ width: 160 }}
          value={status}
          onChange={setStatus}
          options={[
            { label: '合作中', value: 'active' },
            { label: '暂停新增推广', value: 'paused' },
            { label: '已终止', value: 'terminated' },
          ]}
        />
        <Button icon={<ReloadOutlined />} onClick={load} />
        <Button type="primary" icon={<PlusOutlined />} onClick={() => setOpen(true)}>
          新建导游档案
        </Button>
      </div>
      <Table
        rowKey="id"
        size="small"
        loading={loading}
        dataSource={rows}
        onRow={(r) => ({ onClick: () => nav(`/guides/${r.id}`), style: { cursor: 'pointer' } })}
        columns={[
          { title: '编号', dataIndex: 'guide_no' },
          { title: '展示名', dataIndex: 'display_name' },
          { title: '联系信息', dataIndex: 'phone' },
          { title: '带团景区', render: (_, r) => (JSON.parse(r.scenic_areas || '[]').join('、') || '-') },
          { title: '负责运营', dataIndex: 'operator_name' },
          {
            title: '合作状态',
            dataIndex: 'status',
            render: (s) => <Tag color={GUIDE_STATUS[s]?.color}>{GUIDE_STATUS[s]?.text ?? s}</Tag>,
          },
          {
            title: '可提现（元）',
            render: (_, r) => fen2yuan(r.withdrawable_fen),
          },
          {
            title: '待结算（元）',
            render: (_, r) => fen2yuan(r.pending_settle_fen),
          },
          {
            title: '冻结/待抵扣',
            render: (_, r) => `${fen2yuan(r.frozen_fen)} / ${fen2yuan(r.pending_deduct_fen)}`,
          },
          {
            title: '已提现（元）',
            render: (_, r) => fen2yuan(r.paid_out_fen),
          },
        ]}
      />

      <Modal
        title="新建导游档案"
        open={open}
        onCancel={() => setOpen(false)}
        onOk={create}
        okText="创建"
        destroyOnClose
      >
        <Form form={form} layout="vertical">
          <Form.Item name="displayName" label="展示名" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="phone" label="联系手机号" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="username" label="工作台登录名（默认手机号）">
            <Input placeholder="默认使用手机号" />
          </Form.Item>
          <Form.Item name="scenicAreas" label="带团景区（逗号分隔）">
            <Input placeholder="故宫, 天坛" />
          </Form.Item>
          <Form.Item name="operatorName" label="负责运营">
            <Input />
          </Form.Item>
          <Form.Item name="platformUserId" label="听着游用户内部编号（可选，用于识别本人自购）">
            <Input />
          </Form.Item>
          <Form.Item name="note" label="合作备注">
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
