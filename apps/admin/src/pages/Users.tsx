import { useEffect, useMemo, useState } from 'react';
import { Card, Table, Input, Tag, App as AntApp, Space, Alert, Select, Button } from 'antd';
import { useNavigate } from 'react-router-dom';
import { api, fen2yuan } from '../api';

// 分佣用户列表（仅分佣用户；点击行跳详情页 /users/:userId）
export default function UsersPage() {
  const [userId, setUserId] = useState<string>('');
  const [list, setList] = useState<any[]>([]);
  const [roles, setRoles] = useState<any[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [searchLoading, setSearchLoading] = useState(false);
  // 筛选：身份 / 合作状态 / 角色
  const [fTier, setFTier] = useState<string | undefined>();
  const [fStatus, setFStatus] = useState<string | undefined>();
  const [fRole, setFRole] = useState<string | undefined>();
  const { message } = AntApp.useApp();
  const nav = useNavigate();

  const loadList = async () => {
    setListLoading(true);
    try {
      const rows = await api('GET', '/api/admin/stats/users?range=total');
      // 仅展示分佣用户（普通用户不在列表中；仍可通过上方编号搜索进入详情）
      setList(
        (rows ?? [])
          .filter((r: any) => r.tier === 'l1' || r.tier === 'l2')
          .sort((a: any, b: any) => {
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

  useEffect(() => {
    loadList();
    api('GET', '/api/admin/roles').then(setRoles).catch(() => {});
  }, []);

  const search = async () => {
    if (!userId.trim()) return message.warning('请输入用户编号');
    setSearchLoading(true);
    try {
      await api('GET', `/api/admin/users/${encodeURIComponent(userId.trim())}`);
      nav(`/users/${encodeURIComponent(userId.trim())}`);
    } catch (e: any) {
      message.error(e.message);
    } finally {
      setSearchLoading(false);
    }
  };

  const filtered = useMemo(
    () =>
      list.filter(
        (r) =>
          (!fTier || r.tier === fTier) &&
          (!fStatus || (r.cooperationStatus ?? 'active') === fStatus) &&
          (!fRole || r.roleName === fRole)
      ),
    [list, fTier, fStatus, fRole]
  );

  const clearFilters = () => {
    setFTier(undefined);
    setFStatus(undefined);
    setFRole(undefined);
  };
  const hasFilter = fTier || fStatus || fRole;

  const totalComm = (u: any) => (u.commissionCounts ?? []).reduce((s: number, c: any) => s + c.cnt, 0);

  return (
    <div>
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 12 }}
        message="仅展示分佣用户（一级/二级）；点击行进入详情页。普通用户可通过上方编号搜索进入详情。邀请码用于发展二级下线（永久绑定），物料码用于锁客（受锁客期约束）。"
      />
      <Space wrap style={{ marginBottom: 16 }}>
        <Input.Search
          placeholder="用户编号（如 u-zhang）"
          value={userId}
          onChange={(e) => setUserId(e.target.value)}
          onSearch={search}
          style={{ width: 300 }}
          enterButton
          loading={searchLoading}
        />
        <Select
          allowClear
          placeholder="身份"
          style={{ width: 120 }}
          value={fTier}
          onChange={setFTier}
          options={[
            { label: '一级分佣', value: 'l1' },
            { label: '二级分佣', value: 'l2' },
          ]}
        />
        <Select
          allowClear
          placeholder="合作状态"
          style={{ width: 120 }}
          value={fStatus}
          onChange={setFStatus}
          options={[
            { label: '合作中', value: 'active' },
            { label: '暂停推广', value: 'paused' },
            { label: '已终止', value: 'terminated' },
          ]}
        />
        <Select
          allowClear
          placeholder="角色"
          showSearch
          style={{ width: 160 }}
          value={fRole}
          onChange={setFRole}
          options={roles.map((r: any) => ({ label: r.role_name, value: r.role_name }))}
        />
        {hasFilter && <Button onClick={clearFilters}>重置</Button>}
      </Space>

      <Card title={`分佣用户（${filtered.length}${hasFilter ? ` / 总 ${list.length}` : ''}）`} size="small">
        <Table
          size="small"
          rowKey="userId"
          loading={listLoading}
          dataSource={filtered}
          pagination={{ pageSize: 15, showTotal: (t: number) => `共 ${t} 个用户` }}
          onRow={(r) => ({
            onClick: () => nav(`/users/${encodeURIComponent(r.userId)}`),
            style: { cursor: 'pointer' },
          })}
          columns={[
            { title: '用户编号', dataIndex: 'userId', width: 120 },
            { title: '姓名', dataIndex: 'name', width: 80, render: (v) => v || '—' },
            {
              title: '身份',
              dataIndex: 'tier',
              width: 90,
              render: (t: string) =>
                t === 'l1' ? <Tag color="gold">一级分佣</Tag> :
                t === 'l2' ? <Tag color="cyan">二级分佣</Tag> :
                <Tag>普通用户</Tag>,
            },
            {
              title: '合作状态',
              dataIndex: 'cooperationStatus',
              width: 90,
              render: (s: string) =>
                s === 'active' ? <Tag color="green">合作中</Tag> :
                s === 'paused' ? <Tag color="orange">暂停推广</Tag> :
                <Tag color="red">已终止</Tag>,
            },
            {
              title: '工作台账号',
              dataIndex: 'accountUsername',
              width: 120,
              render: (v) => v || <Tag>未开通</Tag>,
            },
            { title: '角色', dataIndex: 'roleName', width: 100, render: (v) => v || '—' },
            {
              title: '邀请码',
              dataIndex: 'inviteCode',
              width: 90,
              render: (v) => <Tag color="orange">{v}</Tag>,
            },
            {
              title: '物料码',
              dataIndex: 'materialCode',
              width: 90,
              render: (v) => (v ? <Tag color="purple">{v}</Tag> : '—'),
            },
            { title: 'openId', width: 100, render: (_, r) => (r.openid ? `${String(r.openid).slice(0, 6)}****` : '—') },
            { title: '下线人数', dataIndex: 'downlineCount', width: 80 },
            { title: '锁客人数', dataIndex: 'buyerCount', width: 80 },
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
    </div>
  );
}
