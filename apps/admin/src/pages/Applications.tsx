import { useEffect, useState } from 'react';
import { Table, Tag, Button, App as AntApp, Alert, Input, Segmented, Descriptions } from 'antd';
import { api, ts2str } from '../api';

const TYPE_TEXT: Record<string, { label: string; color: string }> = {
  new: { label: '直接申请', color: 'blue' },
  upgrade: { label: '二级升级', color: 'purple' },
  driver: { label: '注册登记', color: 'cyan' },
};

// 申请审批：一级申请 / 二级升级申请 / 司机领卡申请（地推员 H5 提交）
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

  const displayName = (r: any) => r.applicant_name || r.name || r.user_id || '—';

  const review = (r: any, approve: boolean) => {
    const typeLabel =
      r.type === 'driver' ? '注册登记' : r.type === 'upgrade' ? '升级' : '一级分佣';
    const isInvite = r.code_type === 'invite';
    const isDirectL1 = r.type === 'driver' && r.code_type === 'none';
    const title = approve ? `通过「${displayName(r)}」的${typeLabel}申请？` : `拒绝「${displayName(r)}」的${typeLabel}申请？`;
    let note = '';
    modal.confirm({
      title,
      width: 520,
      content: (
        <div style={{ marginTop: 8 }}>
          {r.type === 'driver' && (
            <Descriptions column={1} size="small" bordered>
              <Descriptions.Item label="用户名">{r.applicant_name || '—'}</Descriptions.Item>
              <Descriptions.Item label="手机号">{r.applicant_phone || '—'}</Descriptions.Item>
              <Descriptions.Item label={isInvite ? '邀请码（一级分佣者）' : isDirectL1 ? '兑换码 / 邀请码' : '兑换码'}>
                {isDirectL1 ? (
                  <Tag color="gold">未填写（申请一级分佣用户）</Tag>
                ) : (
                  <>
                    <span style={{ fontFamily: 'monospace', fontWeight: 700 }}>{r.material_code || '—'}</span>{' '}
                    {isInvite ? <Tag color="blue">邀请码注册</Tag> : <Tag>兑换码注册</Tag>}
                  </>
                )}
              </Descriptions.Item>
              <Descriptions.Item label="邀请人">
                {isDirectL1
                  ? '—'
                  : isInvite
                    ? r.inviter_name || r.inviter_user_id || '—'
                    : r.inviter_user_id
                      ? `${r.inviter_name || r.inviter_user_id}（审批通过后挂为其二级）`
                      : '—（无邀请人）'}
              </Descriptions.Item>
              <Descriptions.Item label="服务号关注">
                {r.openid ? <Tag color="green">已获取 openId</Tag> : <Tag color="orange">未关注（未获取 openId，分账将无法到账）</Tag>}
              </Descriptions.Item>
              {approve && (
                <Descriptions.Item label="通过后">
                  {isInvite
                    ? '创建二级分佣用户并成为邀请码主人（一级）的二级下线；开通工作台账号（登录名默认手机号，初始密码仅本次展示）'
                    : isDirectL1
                      ? '创建一级分佣用户（默认角色 l1_default）；开通工作台账号（登录名默认手机号，初始密码仅本次展示）'
                      : '创建二级分佣用户并关联该物料码；开通工作台账号（登录名默认手机号，初始密码仅本次展示）'}
                </Descriptions.Item>
              )}
            </Descriptions>
          )}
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
          const out = await api('POST', `/api/admin/applications/${r.id}/${approve ? 'approve' : 'reject'}`, { note });
          if (approve && out?.driverAccount) {
            modal.success({
              title: '已通过，分佣用户已创建',
              width: 460,
              content: (
                <div style={{ lineHeight: 1.9 }}>
                  <div>
                    用户编号：<b>{out.user_id}</b>
                    {out.code_type === 'invite'
                      ? '（已绑定为邀请码主人的二级下线）'
                      : out.code_type === 'none'
                        ? '（已创建为一级分佣用户）'
                        : `（已关联物料码 ${out.material_code}）`}
                  </div>
                  <div>工作台登录名：<b>{out.driverAccount.username}</b></div>
                  <div>
                    初始密码：<b style={{ color: '#fa541c' }}>{out.driverAccount.initialPassword}</b>
                    <div style={{ color: '#999', fontSize: 12 }}>仅本次展示，请转交对方；首次登录需修改密码。</div>
                  </div>
                </div>
              ),
              okText: '知道了',
            });
          } else {
            message.success(approve ? '已通过' : '已拒绝');
          }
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
        message="三类申请：一级分佣申请（用户在工作台提交）、二级升级申请（达订单数阈值后提交）、注册登记申请（地推员 H5 提交：用户名+手机号+兑换码或邀请码，码选填）。通过后自动创建分佣用户并开通工作台账号——初始密码仅在通过时展示一次；填兑换码→二级并关联物料卡；填邀请码→二级并成为邀请码主人（一级）的下线；不填码→一级分佣用户。"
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
          {
            title: '申请类型', dataIndex: 'type', width: 100,
            render: (t: string) => <Tag color={TYPE_TEXT[t]?.color}>{TYPE_TEXT[t]?.label ?? t}</Tag>,
          },
          {
            title: '用户编号', dataIndex: 'user_id', width: 110,
            render: (v: string) => v || <span style={{ color: '#999' }}>待创建</span>,
          },
          {
            title: '姓名', width: 90,
            render: (_: any, r: any) => r.applicant_name || r.name || '—',
          },
          {
            title: '手机号', width: 120,
            render: (_: any, r: any) => r.applicant_phone || '—',
          },
          {
            title: '兑换码/邀请码', width: 150,
            render: (_: any, r: any) => {
              if (r.type === 'driver' && r.code_type === 'none') return <Tag color="gold">无码 · 申请一级</Tag>;
              return r.material_code ? (
                <span>
                  {r.code_type === 'invite' ? <Tag color="blue">邀请码</Tag> : <Tag>兑换码</Tag>}{' '}
                  <span style={{ fontFamily: 'monospace', fontWeight: 700 }}>{r.material_code}</span>
                </span>
              ) : '—';
            },
          },
          {
            title: '邀请人', width: 140,
            render: (_: any, r: any) => {
              if (r.type !== 'driver') return '—';
              if (!r.inviter_user_id) return <span style={{ color: '#999' }}>—</span>;
              return (
                <span>
                  {r.inviter_name || r.inviter_user_id}
                  {r.inviter_is_l1 ? <Tag color="gold" style={{ marginLeft: 4 }}>一级</Tag> : null}
                </span>
              );
            },
          },
          {
            title: '服务号关注', width: 100,
            render: (_: any, r: any) =>
              r.type !== 'driver' ? '—' : r.openid ? <Tag color="green">已关注</Tag> : <Tag color="orange">未关注</Tag>,
          },
          {
            title: '当前身份', width: 90,
            render: (_: any, r: any) =>
              r.type === 'driver'
                ? '普通用户'
                : r.distributor_tier === 'l1' ? '一级' : r.distributor_tier === 'l2' ? '二级' : '普通用户',
          },
          { title: '订单数', dataIndex: 'order_count', width: 70, render: (v: any) => v ?? '—' },
          { title: '申请理由', dataIndex: 'reason', ellipsis: true, render: (v: any) => v || '—' },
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