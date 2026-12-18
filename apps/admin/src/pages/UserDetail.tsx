import { useEffect, useState } from 'react';
import { Card, Table, Tag, Descriptions, Button, App as AntApp, Space } from 'antd';
import { useParams, useNavigate } from 'react-router-dom';
import { api, fen2yuan, ts2str, COMMISSION_STATUS } from '../api';

// 用户分佣详情（独立页面：/users/:userId）
export default function UserDetailPage() {
  const { userId } = useParams();
  const nav = useNavigate();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const { message } = AntApp.useApp();

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      try {
        const r = await api('GET', `/api/admin/users/${encodeURIComponent(userId!)}`);
        setData(r);
      } catch (e: any) {
        message.error(e.message);
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [userId]);

  if (loading) return <div>加载中…</div>;
  if (!data) return <div>未找到用户</div>;

  return (
    <div>
      <Space style={{ marginBottom: 16 }}>
        <Button onClick={() => nav('/users')}>← 返回用户列表</Button>
      </Space>

      <Card title={`用户 ${data.user.user_id}`} size="small">
        <Descriptions bordered size="small" column={3}>
          <Descriptions.Item label="姓名">{data.user.name || '—'}</Descriptions.Item>
          <Descriptions.Item label="邀请码">
            <Tag color="orange">{data.user.invite_code}</Tag>
          </Descriptions.Item>
          <Descriptions.Item label="openId">
            {data.user.openid ? `${data.user.openid.slice(0, 6)}****${data.user.openid.slice(-4)}` : '—'}
          </Descriptions.Item>
          <Descriptions.Item label="邀请人">
            {data.chain ? data.chain.inviter_user_id : '—（无上级）'}
          </Descriptions.Item>
          <Descriptions.Item label="注册时间">{ts2str(data.user.registered_at)}</Descriptions.Item>
          <Descriptions.Item label="邀请人数">{data.invitees?.length ?? 0}</Descriptions.Item>
        </Descriptions>
      </Card>

      <Card title="分佣资金池" size="small" style={{ marginTop: 16 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: 12 }}>
          {[
            ['待结算', 'pending_settle_fen', '#fa8c16'],
            ['分账中', 'sharing_fen', '#1677ff'],
            ['已分账', 'shared_fen', '#52c41a'],
            ['冻结', 'frozen_fen', '#ff4d4f'],
            ['待抵扣', 'pending_deduct_fen', '#722ed1'],
          ].map(([label, key, color]) => {
            const v = data.stats?.balances?.[key as string] ?? 0;
            return (
              <div key={label} style={{ padding: 12, background: '#fafafa', borderRadius: 8 }}>
                <div style={{ color: '#999', fontSize: 12 }}>{label}</div>
                <div style={{ fontSize: 18, fontWeight: 700, color }}>¥{fen2yuan(v)}</div>
              </div>
            );
          })}
        </div>
      </Card>

      <Card title={`佣金明细（${data.commissions?.length ?? 0} 条）`} size="small" style={{ marginTop: 16 }}>
        <Table
          size="small"
          rowKey="id"
          dataSource={data.commissions ?? []}
          pagination={{ pageSize: 20 }}
          columns={[
            { title: '佣金单号', dataIndex: 'commission_no', ellipsis: true },
            { title: '订单号', dataIndex: 'order_no', ellipsis: true },
            { title: '级别', render: (_: any, r: any) => (r.level === 1 ? '一级' : '二级') },
            { title: '基数（元）', render: (_: any, r: any) => fen2yuan(r.base_fen) },
            { title: '比例', render: (_: any, r: any) => `${(r.level_bps / 100).toFixed(0)}%` },
            { title: '佣金（元）', render: (_: any, r: any) => fen2yuan(r.amount_fen) },
            {
              title: '状态',
              dataIndex: 'status',
              render: (s: string) => <Tag color={COMMISSION_STATUS[s]?.color}>{COMMISSION_STATUS[s]?.text ?? s}</Tag>,
            },
            { title: '预计分账', render: (_: any, r: any) => ts2str(r.expected_settle_at) },
          ]}
        />
      </Card>

      {data.invitees?.length > 0 && (
        <Card title={`邀请的人（${data.invitees.length}）`} size="small" style={{ marginTop: 16 }}>
          <Table
            size="small"
            rowKey="id"
            dataSource={data.invitees}
            pagination={false}
            columns={[
              { title: '用户编号', dataIndex: 'user_id' },
              { title: '绑定时间', render: (_: any, r: any) => ts2str(r.bound_at) },
              { title: '来源', dataIndex: 'source_ref', ellipsis: true },
            ]}
          />
        </Card>
      )}
    </div>
  );
}
