import { useEffect, useState } from 'react';
import { Card, Table, Input, Tag, Descriptions, App as AntApp, Space, Alert } from 'antd';
import { api, fen2yuan, ts2str, COMMISSION_STATUS } from '../api';

// 用户分佣：默认显示用户列表（有佣金/有邀请的优先），点击行展开详情；也可搜索
export default function UsersPage() {
  const [userId, setUserId] = useState<string>('');
  const [result, setResult] = useState<any>(null);
  const [list, setList] = useState<any[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const { message } = AntApp.useApp();

  const loadList = async () => {
    setListLoading(true);
    try {
      const rows = await api('GET', '/api/admin/stats/users?range=total');
      // 按有佣金的排前面
      setList(
        (rows ?? []).sort((a: any, b: any) => {
          const aC = (a.commissionCounts ?? []).reduce((s: number, c: any) => s + c.cnt, 0);
          const bC = (b.commissionCounts ?? []).reduce((s: number, c: any) => s + c.cnt, 0);
          return bC - aC;
        })
      );
    } catch (e: any) {
      message.error(e.message);
    } finally {
      setListLoading(false);
    }
  };

  const loadDetail = async (uid: string) => {
    setDetailLoading(true);
    try {
      const r = await api('GET', `/api/admin/users/${encodeURIComponent(uid)}`);
      setResult(r);
    } catch (e: any) {
      message.error(e.message);
      setResult(null);
    } finally {
      setDetailLoading(false);
    }
  };

  useEffect(() => {
    loadList();
  }, []);

  const search = async () => {
    if (!userId.trim()) return message.warning('请输入用户编号');
    loadDetail(userId.trim());
  };

  const totalComm = (u: any) => (u.commissionCounts ?? []).reduce((s: number, c: any) => s + c.cnt, 0);

  return (
    <div>
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 12 }}
        message="点击用户行查看邀请链、邀请码、分佣余额与佣金明细。正式环境用户数据由听着游小程序注册后自动同步。"
      />
      <Space style={{ marginBottom: 16 }}>
        <Input.Search
          placeholder="用户编号（如 u-zhang、u-001）"
          value={userId}
          onChange={(e) => setUserId(e.target.value)}
          onSearch={search}
          style={{ width: 300 }}
          enterButton
          loading={detailLoading}
        />
      </Space>

      {/* 用户列表（默认展示，点击查详情） */}
      <Card title={`用户列表（${list.length}）`} size="small" style={{ marginBottom: 16 }}>
        <Table
          size="small"
          rowKey="userId"
          loading={listLoading}
          dataSource={list}
          pagination={{ pageSize: 15, showTotal: (t: number) => `共 ${t} 个用户` }}
          onRow={(r) => ({
            onClick: () => {
              setUserId(r.userId);
              loadDetail(r.userId);
            },
            style: { cursor: 'pointer' },
          })}
          columns={[
            { title: '用户编号', dataIndex: 'userId', width: 120 },
            { title: '姓名', dataIndex: 'name', width: 80, render: (v) => v || '—' },
            {
              title: '邀请码',
              dataIndex: 'inviteCode',
              width: 90,
              render: (v) => <Tag color="orange">{v}</Tag>,
            },
            { title: 'openId', width: 100, render: (_, r) => (r.openid ? `${String(r.openid).slice(0, 6)}****` : '—') },
            { title: '邀请人数', dataIndex: 'inviteeCount', width: 80 },
            { title: '佣金条数', width: 80, render: (_, r) => totalComm(r) },
            {
              title: '资金池',
              render: (_, r) => {
                const b = r.balances ?? {};
                return (
                  <span style={{ fontSize: 12 }}>
                    待结算 ¥{fen2yuan(b.pending_settle_fen)} · 分账中 ¥{fen2yuan(b.sharing_fen)} · 已分账 ¥{fen2yuan(b.shared_fen)}
                    {(b.frozen_fen ?? 0) > 0 && ` · 冻结 ¥${fen2yuan(b.frozen_fen)}`}
                    {(b.pending_deduct_fen ?? 0) > 0 && ` · 待抵扣 ¥${fen2yuan(b.pending_deduct_fen)}`}
                  </span>
                );
              },
            },
          ]}
        />
      </Card>

      {/* 选中用户详情 */}
      {result && (
        <>
          <Card title={`用户 ${result.user.user_id}`} size="small">
            <Descriptions bordered size="small" column={3}>
              <Descriptions.Item label="姓名">{result.user.name || '—'}</Descriptions.Item>
              <Descriptions.Item label="邀请码">
                <Tag color="orange">{result.user.invite_code}</Tag>
              </Descriptions.Item>
              <Descriptions.Item label="openId">
                {result.user.openid ? `${result.user.openid.slice(0, 6)}****${result.user.openid.slice(-4)}` : '—'}
              </Descriptions.Item>
              <Descriptions.Item label="邀请人">
                {result.chain ? result.chain.inviter_user_id : '—（无上级）'}
              </Descriptions.Item>
              <Descriptions.Item label="注册时间">{ts2str(result.user.registered_at)}</Descriptions.Item>
              <Descriptions.Item label="邀请人数">{result.invitees?.length ?? 0}</Descriptions.Item>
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
                const v = result.stats?.balances?.[key as string] ?? 0;
                return (
                  <div key={label} style={{ padding: 12, background: '#fafafa', borderRadius: 8 }}>
                    <div style={{ color: '#999', fontSize: 12 }}>{label}</div>
                    <div style={{ fontSize: 18, fontWeight: 700, color }}>¥{fen2yuan(v)}</div>
                  </div>
                );
              })}
            </div>
          </Card>

          <Card title={`佣金明细（${result.commissions?.length ?? 0} 条）`} size="small" style={{ marginTop: 16 }}>
            <Table
              size="small"
              rowKey="id"
              dataSource={result.commissions ?? []}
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

          {result.invitees?.length > 0 && (
            <Card title={`邀请的人（${result.invitees.length}）`} size="small" style={{ marginTop: 16 }}>
              <Table
                size="small"
                rowKey="id"
                dataSource={result.invitees}
                pagination={false}
                columns={[
                  { title: '用户编号', dataIndex: 'user_id' },
                  { title: '绑定时间', render: (_: any, r: any) => ts2str(r.bound_at) },
                  { title: '来源', dataIndex: 'source_ref', ellipsis: true },
                ]}
              />
            </Card>
          )}
        </>
      )}
    </div>
  );
}
