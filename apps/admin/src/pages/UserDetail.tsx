import { useEffect, useState } from 'react';
import { Card, Table, Tag, Descriptions, Button, App as AntApp, Space, Select, Popconfirm, Input } from 'antd';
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
  const [tierInput, setTierInput] = useState<string | undefined>();
  const [savingTier, setSavingTier] = useState(false);
  const [creatingAccount, setCreatingAccount] = useState(false);
  const [resetting, setResetting] = useState(false);
  const { message, modal } = AntApp.useApp();

  const load = async () => {
    setLoading(true);
    try {
      const r = await api('GET', `/api/admin/users/${encodeURIComponent(userId!)}`);
      setData(r);
      setRoleInput(r.user?.role_name ?? undefined);
      setTierInput(r.user?.distributor_tier ?? undefined);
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

  // ---- 分佣身份（二级 ↔ 一级） ----
  const saveTier = async () => {
    if (!tierInput) return message.warning('请选择身份');
    setSavingTier(true);
    try {
      const u = await api('PATCH', `/api/admin/users/${encodeURIComponent(userId!)}/tier`, { tier: tierInput });
      message.success(`身份已调整为${TIER_TEXT[u.distributor_tier]?.text ?? tierInput}${u.role_name ? `（角色：${u.role_name}）` : ''}`);
      load();
    } catch (e: any) {
      message.error(e.message);
    } finally {
      setSavingTier(false);
    }
  };

  // ---- 工作台账号 ----
  const openCreateAccount = () => {
    let username = '';
    modal.confirm({
      title: `为「${data.user.name || data.user.user_id}」开通工作台账号？`,
      content: (
        <div style={{ marginTop: 8 }}>
          <Input
            placeholder={`登录名（默认手机号${data.user.phone ? ` ${data.user.phone}` : '，无手机号则用编号'}）`}
            onChange={(e) => (username = e.target.value)}
          />
          <div style={{ color: '#999', fontSize: 12, marginTop: 8 }}>初始密码将自动生成并仅本次展示。</div>
        </div>
      ),
      okText: '开通',
      onOk: async () => {
        setCreatingAccount(true);
        try {
          const r = await api('POST', `/api/admin/users/${encodeURIComponent(userId!)}/account`, {
            username: username || undefined,
          });
          modal.success({
            title: '工作台账号已开通',
            content: (
              <div>
                <p>登录名：<b>{r.account.username}</b></p>
                <p>初始密码：<b style={{ color: '#fa541c' }}>{r.initialPassword}</b>（仅本次展示，请告知用户）</p>
              </div>
            ),
          });
          load();
        } catch (e: any) {
          message.error(e.message);
          throw e;
        } finally {
          setCreatingAccount(false);
        }
      },
    });
  };

  const resetPassword = async () => {
    setResetting(true);
    try {
      const r = await api('POST', `/api/admin/users/${encodeURIComponent(userId!)}/account/reset-password`, {});
      modal.success({
        title: '密码已重置',
        content: (
          <div>
            <p>登录名：<b>{r.username}</b></p>
            <p>新密码：<b style={{ color: '#fa541c' }}>{r.initialPassword}</b>（仅本次展示，请告知用户）</p>
          </div>
        ),
      });
    } catch (e: any) {
      message.error(e.message);
    } finally {
      setResetting(false);
    }
  };

  const toggleAccount = async () => {
    const to = data.account.status === 'enabled' ? 'disabled' : 'enabled';
    try {
      await api('PATCH', `/api/admin/users/${encodeURIComponent(userId!)}/account`, { status: to });
      message.success(to === 'enabled' ? '已启用登录' : '已停用登录');
      load();
    } catch (e: any) {
      message.error(e.message);
    }
  };

  // ---- 合作状态 ----
  const openStatusChange = (to: 'active' | 'paused' | 'terminated') => {
    let reason = '';
    modal.confirm({
      title: to === 'paused' ? '暂停该用户的推广？' : to === 'active' ? '恢复该用户的合作？' : '终止与该用户的合作？',
      content: (
        <div style={{ marginTop: 8 }}>
          <Input placeholder="变更原因（必填）" onChange={(e) => (reason = e.target.value)} />
          {to === 'terminated' && (
            <div style={{ color: '#ff4d4f', fontSize: 12, marginTop: 8 }}>终止为终态，不可恢复；历史佣金正常结算。</div>
          )}
        </div>
      ),
      okText: to === 'active' ? '恢复' : to === 'paused' ? '暂停' : '终止',
      okButtonProps: to === 'active' ? undefined : { danger: true },
      onOk: async () => {
        if (!reason.trim()) {
          message.warning('请填写变更原因');
          throw new Error('原因必填');
        }
        try {
          await api('POST', `/api/admin/users/${encodeURIComponent(userId!)}/cooperation-status`, { to, reason: reason.trim() });
          message.success('状态已变更');
          load();
        } catch (e: any) {
          message.error(e.message);
          throw e;
        }
      },
    });
  };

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
  // 可选角色：启用中（角色通过绑定规则获得比例，无层级限制）
  const selectableRoles = roles.filter((r: any) => r.status === 'active');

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

      <Card title="分佣身份" size="small" style={{ marginTop: 16 }}>
        {data.user.distributor_tier === 'l1' ? (
          <Space wrap>
            {tier && <Tag color={tier.color}>{tier.text}</Tag>}
            <span style={{ color: '#999', fontSize: 12 }}>
              一级分佣用户不可调整为二级（仅支持二级调整为一级）
            </span>
          </Space>
        ) : data.user.distributor_tier === 'l2' ? (
          <Space wrap>
            <Select
              style={{ width: 200 }}
              value={tierInput}
              onChange={setTierInput}
              options={[
                { value: 'l2', label: '二级分佣用户' },
                { value: 'l1', label: '一级分佣用户' },
              ]}
            />
            <Popconfirm
              title={`确认将身份调整为「${TIER_TEXT[tierInput ?? '']?.text ?? ''}」？`}
              description="调整为一级后立即可用邀请码发展二级下线；默认角色随层级切换（自定义角色保留）；已产生的佣金不变。一级不可再降回二级。"
              onConfirm={saveTier}
              disabled={!tierInput || tierInput === data.user.distributor_tier}
            >
              <Button
                type="primary"
                loading={savingTier}
                disabled={!tierInput || tierInput === data.user.distributor_tier}
              >
                保存身份
              </Button>
            </Popconfirm>
            <span style={{ color: '#999', fontSize: 12 }}>
              当前：{tier ? tier.text : '—'}。二级可调整为一级（不可逆）；默认角色随层级自动切换为 l1_default
            </span>
          </Space>
        ) : (
          <span style={{ color: '#999', fontSize: 13 }}>
            普通用户无分佣身份——需用户提交申请并审批通过成为分佣用户后，才可调整身份。
          </span>
        )}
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
                label: `${r.role_name}${r.rule_title ? `（${r.rule_title}：一级 ${(r.level1_bps / 100).toFixed(0)}% / 二级 ${(r.level2_bps / 100).toFixed(0)}%）` : '（未绑定规则）'}`,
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
              仅可选启用中的角色；角色未绑定规则时不计佣
            </span>
          </Space>
        ) : (
          <span style={{ color: '#999', fontSize: 13 }}>
            普通用户无计佣角色——需用户申请并审批通过成为分佣用户后，才可分配角色。
          </span>
        )}
      </Card>

      <Card title="工作台账号" size="small" style={{ marginTop: 16 }}>
        {data.account ? (
          <Space wrap>
            <Descriptions bordered size="small" column={3} style={{ flex: 1 }}>
              <Descriptions.Item label="登录名">{data.account.username}</Descriptions.Item>
              <Descriptions.Item label="状态">
                {data.account.status === 'enabled' ? <Tag color="green">启用</Tag> : <Tag color="red">停用</Tag>}
              </Descriptions.Item>
              <Descriptions.Item label="最近登录">{ts2str(data.account.last_login_at)}</Descriptions.Item>
            </Descriptions>
            <Button onClick={() => resetPassword()} loading={resetting}>重置密码</Button>
            <Button
              onClick={() => toggleAccount()}
              danger={data.account.status === 'enabled'}
            >
              {data.account.status === 'enabled' ? '停用登录' : '启用登录'}
            </Button>
          </Space>
        ) : (
          <Space wrap>
            <Button type="primary" loading={creatingAccount} onClick={openCreateAccount}>
              开通工作台账号
            </Button>
            <span style={{ color: '#999', fontSize: 12 }}>
              开通后用户可用账号密码登录 H5 工作台（钱包/手卡/申请/反馈）。登录名默认用手机号，初始密码仅创建时展示一次。
            </span>
          </Space>
        )}
      </Card>

      <Card title="合作状态" size="small" style={{ marginTop: 16 }}
        extra={
          data.user.cooperation_status === 'active' ? <Tag color="green">合作中</Tag> :
          data.user.cooperation_status === 'paused' ? <Tag color="orange">暂停推广</Tag> :
          <Tag color="red">已终止</Tag>
        }
      >
        <Space wrap>
          {data.user.cooperation_status !== 'terminated' && (
            <>
              {data.user.cooperation_status === 'active' && (
                <Button danger onClick={() => openStatusChange('paused')}>暂停推广</Button>
              )}
              {data.user.cooperation_status === 'paused' && (
                <Button type="primary" onClick={() => openStatusChange('active')}>恢复合作</Button>
              )}
              <Button danger onClick={() => openStatusChange('terminated')}>终止合作</Button>
            </>
          )}
          {data.user.cooperation_status === 'terminated' && (
            <span style={{ color: '#999', fontSize: 12 }}>终止为终态，不可恢复。历史佣金正常结算。</span>
          )}
        </Space>
        <div style={{ color: '#999', fontSize: 12, marginTop: 8 }}>
          暂停/终止后新订单不计佣（订单记录「归属人合作已暂停/终止」），已产生的佣金正常结算。
        </div>
        {data.statusHistory?.length > 0 && (
          <Table
            style={{ marginTop: 12 }}
            size="small"
            rowKey="id"
            dataSource={data.statusHistory}
            pagination={false}
            columns={[
              { title: '时间', render: (_: any, r: any) => ts2str(r.created_at), width: 150 },
              {
                title: '变更', width: 140,
                render: (_: any, r: any) => `${r.from_status ?? '开通'} → ${r.to_status}`,
              },
              { title: '原因', dataIndex: 'reason', ellipsis: true },
              { title: '操作人', dataIndex: 'operator', width: 100 },
            ]}
          />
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
