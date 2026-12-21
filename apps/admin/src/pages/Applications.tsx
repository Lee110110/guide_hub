import { useEffect, useState } from 'react';
import { Table, Tag, Button, App as AntApp, Alert, Modal, Input, Segmented, Descriptions } from 'antd';
import { api, ts2str } from '../api';

// 申请审批：一级分佣用户申请 / 二级升级申请
export default function ApplicationsPage() {
  const [rows, setRows] = useState<any[]>([]);
  const [status, setStatus] = useState<string>('pending');
  const [loading, setLoading] = useState(false);
  const { modal, message } = AntApp.useApp();

  const load = async () => {
    setLoading(true);
    try {
      const params = status ? `?status=${status}` : '';
      setRows(await api('GET', `/api/admin/applications${params}`));
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, [status]);

  const review = (r: any, approve: boolean) => {
    const title = approve
      ? `通过「${r.name || r.user_id}」的${r.type === 'upgrade' ? '升级' : '一级分佣'}申请？`
      : `拒绝该申请？`;
    let note = '';
    modal.confirm({
      title,
      content: (
        <div style={{ marginTop: 8 }}>
          {r.type === 'upgrade' && (
            <Descriptions column={1} size="small" bordered>
              <Descriptions.Item label="当前身份">{r.distributor_tier === 'l2' ? '二级分佣用户' : '普通用户'}</Descriptions.Item>
              <Descriptions.Item label="累计订单数">{r.order_count ?? '—'}</Descriptions.Item>
            </Descriptions>
          )}
          <div style={{ marginTop: 8 }}>
            <Input placeholder="审批备注（可留空）" onChange={(e) => (note = e.target.value)} />
          </div>
        </div>
      ),
      okText: approve ? '通过' : '拒绝',
      okButtonProps: approve ? { type: 'primary' } : { danger: true },
      onOk: async () => {
        try {
          await api('POST', `/api/admin/applications/${r.id}/${approve ? 'approve' : 'reject'}`, { note });
          message.success(approve ? '已通过' : '已拒绝');
          load();
        } catch (e: any) {
          message.error(e.message);
        }
      },
    });
  };

  return (
    <div>
      <Alert
        type="info" showIcon style={{ marginBottom: 12 }}
        message="一级分佣用户需申请+审批。二级用户达订单数阈值后自动发起升级申请。通过后用户身份从二级变更为一级。"
      />
      <Segmented
        options={[
          { label: '待审核', value: 'pending' },
          { label: '已通过', value: 'approved' },
          { label: '已拒绝', value: 'rejected' },
        ]}
        value={status}
        onChange={(v) => setStatus(v as string)}
        style={{ marginBottom: 16 }}
      />
      <Table
        rowKey="id"
        size="small"
        loading={loading}
        dataSource={rows}
        pagination={{ pageSize: 20 }}
        columns={[
          { title: 'ID', dataIndex: 'id', width: 50 },
          { title: '用户编号', dataIndex: 'user_id', width: 120 },
          { title: '姓名', dataIndex: 'name', width: 80, render: (v: any) => v || '—' },
          {
            title: '申请类型', dataIndex: 'type', width: 100,
            render: (t: string) => t === 'upgrade'
              ? <Tag color="purple">二级升级</Tag>
              : <Tag color="blue">直接申请</Tag>,
          },
          {
            title: '当前身份', dataIndex: 'distributor_tier', width: 100,
            render: (t: string) => t === 'l1' ? '一级' : t === 'l2' ? '二级' : '普通用户',
          },
          { title: '订单数', dataIndex: 'order_count', width: 70, render: (v: any) => v ?? '—' },
          { title: '申请理由', dataIndex: 'reason', ellipsis: true },
          {
            title: '状态', dataIndex: 'status', width: 80,
            render: (s: string) =>
              s === 'pending' ? <Tag color="orange">待审核</Tag> :
              s === 'approved' ? <Tag color="green">已通过</Tag> :
              <Tag color="red">已拒绝</Tag>,
          },
          { title: '申请时间', render: (_: any, r: any) => ts2str(r.created_at), width: 150 },
          { title: '审批人', dataIndex: 'reviewed_by', width: 80, render: (v: any) => v || '—' },
          {
            title: '操作', width: 130,
            render: (_: any, r: any) =>
              r.status === 'pending' ? (
                <>
                  <Button size="small" type="primary" onClick={() => review(r, true)} style={{ marginRight: 4 }}>通过</Button>
                  <Button size="small" danger onClick={() => review(r, false)}>拒绝</Button>
                </>
              ) : '-',
          },
        ]}
      />
    </div>
  );
}
