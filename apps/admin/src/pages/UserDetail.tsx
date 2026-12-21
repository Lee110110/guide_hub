import { useEffect, useState } from 'react';
import { Card, Table, Tag, Descriptions, Button, App as AntApp, Space, Select, Popconfirm } from 'antd';
import { useParams, useNavigate } from 'react-router-dom';
import { api, fen2yuan, ts2str, COMMISSION_STATUS } from '../api';

const TIER_TEXT: Record<string, { text: string; color: string }> = {
  l1: { text: '一级分佣用户', color: 'gold' },
  l2: { text: '二级分佣用户', color: 'cyan' },
};

// 用户分佣详情（独立页面：/users/:userId）
export default function UserDetailPage() {
  const { userId } = useParams();
  const nav = useNavigate();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [roles, setRoles] = useState<any[]>([]);
  const [roleInput, setRoleInput] = useState<string | undefined>();
  const [savingRole, setSavingRole] = useState(false);
  const { message } = AntApp.useApp();

  const load = async () => {
    setLoading(true);
    try {
      const r = await api('GET', `/api/admin/users/${encodeURIComponent(userId!)}`);
      setData(r);
      setRoleInput(r.user?.role_name ?? undefined);
    } catch (e: any) {
      message.error(e.message);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    load();
    api('GET', '/api/admin/roles').then(setRoles).catch(() => {});
  }, [userId]);

  const saveRole = async () => {
    if (!roleInput) return message.warning('请选择角色');
    setSavingRole(true);
    try {
      await api('PATCH', `/api/admin/users/${encodeURIComponent(userId!)}/role`, { roleName: roleInput });
      message.success('角色已更新，新订单起按新比例计佣');
      load();
    } catch (e: any) {
      message.error(e.message);
    } finally {
      setSavingRole(false);
    }
  };

  if (loading) return <div>加载中…</div>;
  if (!data) return <div>未找到用户</div>;

  const tier = TIER_TEXT[data.user.distributor_tier];
  // 可选角色：启用中 + 层级与用户身份一致
  const selectableRoles = roles.filter(
    (r: any) => r.status === 'active' && r.tier === data.user.distributor_tier
  );

  return (
    <div>
      <Space style={{ marginBottom: 16 }}>
        <Button onClick={() => nav('/users')}>← 返回用户列表</Button>
      </Space>

      <Card title={`用户 ${data.user.user_id}`} size="small">
        <Descriptions bordered size="small" column={3}>
          <Descriptions.Item label="姓名">{data.user.name || '—'}</Descriptions.Item>
          <Descriptions.Item label="分佣身份">
            {tier ? <Tag color={tier.color}>{tier.text}</Tag> : <Tag>普通用户</Tag>}
          </Descriptions.Item>
          <Descriptions.Item label="计佣角色">{data.user.role_name || '—'}</Descriptions.Item>
          <Descriptions.Item label="邀请码">
            <Tag color="orange">{data.user.invite_code}</Tag>
          </Descriptions.Item>
          <Descriptions.Item label="物料码">
            {data.user.material_code ? <Tag color="purple">{data.user.material_code}</Tag> : '—'}
          </Descriptions.Item>
          <Descriptions.Item label="openId">
            {data.user.openid ? `${data.user.openid.slice(0, 6)}****${data.user.openid.slice(-4)}` : '—'}
          </Descriptions.Item>
          <Descriptions.Item label="注册时间">{ts2str(data.user.registered_at)}</Descriptions.Item>
          <Descriptions.Item label="下线人数">{data.downlines?.length ?? 0}</Descriptions.Item>
          <Descriptions.Item label="锁客对象数">
            {
              (
                (data.buyerBindings ?? []) ||
                []
              ).length || (data.buyerBinding ? 1 : 0)
            }
          </Descriptions.Item>
        </Descriptions>
      </Card>

      <Card title="计佣角色分配" size="small" style={{ marginTop: 16 }}>
        {data.user.distributor_tier ? (
          <Space wrap>
            <Select
              style={{ width: 260 }}
              placeholder="选择角色"
              value={roleInput}
              onChange={setRoleInput}
              options={selectableRoles.map((r: any) => ({
                value: r.role_name,
                label: `${r.role_name}（一级 ${(r.level1_bps / 100).toFixed(0)}% / 二级 ${(r.level2_bps / 100).toFixed(0)}%，${r.status === 'active' ? '启用' : '停用'}）`,
              }))}
            />
            <Popconfirm
              title={`确认将角色变更为「${roleInput ?? ''}」？`}
              description="变更后新订单按新角色比例计佣，已产生的佣金不变。"
              onConfirm={saveRole}
              disabled={!roleInput || roleInput === data.user.role_name}
            >
              <Button
                type="primary"
                loading={savingRole}
                disabled={!roleInput || roleInput === data.user.role_name}
              >
                保存角色
              </Button>
            </Popconfirm>
            <span style={{ color: '#999', fontSize: 12 }}>
              仅可选启用中、层级与用户身份（{tier ? tier.text : '—'}）一致的角色
            </span>
          </Space>
        ) : (
          <span style={{ color: '#999', fontSize: 13 }}>
            普通用户无计佣角色——需用户申请并审批通过成为分佣用户后，才可分配角色。
          </span>
        )}
      </Card>

      <Card title="绑定关系" size="small" style={{ marginTop: 16 }}>
        <Descriptions bordered size="small" column={2}>
          <Descriptions.Item label="分佣上级（扫邀请码）">
            {data.distributorBinding ? (
              <Space>
                <a onClick={() => nav(`/users/${encodeURIComponent(data.distributorBinding.inviter_user_id)}`)}>
                  {data.distributorBinding.inviter_user_id}
                </a>
                <Tag color="red">永久绑定</Tag>
                <span style={{ color: '#999', fontSize: 12 }}>绑定于 {ts2str(data.distributorBinding.bound_at)}</span>
              </Space>
            ) : (
              '—（无上级，一级或未绑定）'
            )}
          </Descriptions.Item>
          <Descriptions.Item label="锁客归属（扫物料码）">
            {data.buyerBinding ? (
              <Space>
                <a onClick={() => nav(`/users/${encodeURIComponent(data.buyerBinding.inviter_user_id)}`)}>
                  {data.buyerBinding.inviter_user_id}
                </a>
                {data.buyerBinding.expires_at ? (
                  <Tag color={Date.now() > data.buyerBinding.expires_at ? 'default' : 'blue'}>
                    {Date.now() > data.buyerBinding.expires_at ? '已过期' : `${ts2str(data.buyerBinding.expires_at)} 到期`}
                  </Tag>
                ) : (
                  <Tag color="green">永久</Tag>
                )}
                <span style={{ color: '#999', fontSize: 12 }}>绑定于 {ts2str(data.buyerBinding.bound_at)}</span>
              </Space>
            ) : (
              '—（未锁客，下单不计佣）'
            )}
          </Descriptions.Item>
        </Descriptions>
        <div style={{ color: '#999', fontSize: 12, marginTop: 8 }}>
          分佣上级关系仅管理员可解除（用户管理-解绑下线）；锁客关系到期自动失效，不可手动解除。
        </div>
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

      {data.applications?.length > 0 && (
        <Card title={`申请记录（${data.applications.length}）`} size="small" style={{ marginTop: 16 }}>
          <Table
            size="small"
            rowKey="id"
            dataSource={data.applications}
            pagination={false}
            columns={[
              { title: '类型', dataIndex: 'type', width: 80, render: (t: string) => (t === 'upgrade' ? '二级升级' : '直接申请') },
              { title: '订单数', dataIndex: 'order_count', width: 80, render: (v: any) => v ?? '—' },
              { title: '状态', dataIndex: 'status', width: 80, render: (s: string) =>
                s === 'pending' ? <Tag color="orange">待审核</Tag> :
                s === 'approved' ? <Tag color="green">已通过</Tag> :
                <Tag color="red">已拒绝</Tag> },
              { title: '申请时间', width: 150, render: (_: any, r: any) => ts2str(r.created_at) },
              { title: '备注', dataIndex: 'note', ellipsis: true, render: (v: any) => v || '—' },
            ]}
          />
        </Card>
      )}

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
            { title: '计佣角色', dataIndex: 'beneficiary_role', width: 100, render: (v: any) => v || '—' },
            { title: '基数（元）', render: (_: any, r: any) => fen2yuan(r.base_fen) },
            { title: '比例', render: (_: any, r: any) => `${(r.level_bps / 100).toFixed(2)}%` },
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

      {data.downlines?.length > 0 && (
        <Card title={`下线（${data.downlines.length}，扫邀请码绑定的二级）`} size="small" style={{ marginTop: 16 }}>
          <Table
            size="small"
            rowKey="id"
            dataSource={data.downlines}
            pagination={false}
            columns={[
              { title: '用户编号', dataIndex: 'user_id', render: (v: string) => (
                <a onClick={() => nav(`/users/${encodeURIComponent(v)}`)}>{v}</a>
              ) },
              { title: '绑定时间', render: (_: any, r: any) => ts2str(r.bound_at) },
              { title: '来源', dataIndex: 'source_ref', ellipsis: true },
            ]}
          />
        </Card>
      )}
    </div>
  );
}
