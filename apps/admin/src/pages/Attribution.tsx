import { useState } from 'react';
import { Card, Form, Input, Button, Descriptions, Tag, Table, App as AntApp, Alert, Space, Typography } from 'antd';
import { api, ts2str } from '../api';

const TIER_COLOR: Record<string, string> = { l1: 'gold', l2: 'cyan' };
const TIER_TEXT: Record<string, string> = { l1: '一级分佣用户', l2: '二级分佣用户' };
const CODE_TYPE_TEXT: Record<string, string> = { material: '物料码（兑换码）', invite: '邀请码' };
const CARD_STATUS_TEXT: Record<string, { text: string; color: string }> = {
  unclaimed: { text: '未关联', color: 'default' },
  claimed: { text: '已关联', color: 'green' },
  disabled: { text: '已作废', color: 'red' },
};
const ATTEMPT_RESULT_TEXT: Record<string, string> = {
  created: '已绑定',
  kept_existing: '保留原绑定',
  rejected: '已拒绝',
  expired_rebind: '过期改绑',
};

// 归属查询：按用户编号 / 物料码（兑换码）/ 邀请码 / 访客 ID / 订单号 查归属链与依据
export default function AttributionPage() {
  const [form] = Form.useForm();
  const [result, setResult] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const { message } = AntApp.useApp();

  const search = async (v: any) => {
    const params = new URLSearchParams();
    if (v.code?.trim()) params.set('code', v.code.trim().toLowerCase());
    if (v.userId?.trim()) params.set('userId', v.userId.trim());
    if (v.visitorId?.trim()) params.set('visitorId', v.visitorId.trim());
    if (v.orderNo?.trim()) params.set('orderNo', v.orderNo.trim());
    if (![...params.keys()].length) {
      message.warning('请填写至少一项查询条件');
      return;
    }
    setLoading(true);
    try {
      setResult(await api('GET', `/api/admin/attribution?${params}`));
    } catch (e: any) {
      message.error(e.message);
    } finally {
      setLoading(false);
    }
  };

  const reset = () => {
    form.resetFields();
    setResult(null);
  };

  const expired = (ts?: number | null) => !!ts && Date.now() > ts;

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: 16 }}>
      <Card title="归属查询（按物料码/邀请码 / 用户编号 / 访客 / 订单号）" size="small">
        <Form form={form} layout="vertical" onFinish={search}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 16 }}>
            <Form.Item name="code" label="物料码 / 邀请码（卡上或手卡上的 8 位码）">
              <Input placeholder="如 xtbtqe7n" allowClear style={{ fontFamily: 'monospace' }} />
            </Form.Item>
            <Form.Item name="userId" label="用户内部编号（userId）">
              <Input placeholder="如 u-a、c-d93mzb" allowClear />
            </Form.Item>
            <Form.Item name="visitorId" label="访客 ID（查注册前扫码记录）">
              <Input placeholder="如 v-001（听着游埋点匿名访客 ID）" allowClear />
            </Form.Item>
            <Form.Item name="orderNo" label="订单号">
              <Input placeholder="如 DEMO-1" allowClear />
            </Form.Item>
          </div>
          <Space>
            <Button type="primary" htmlType="submit" loading={loading}>查询</Button>
            <Button onClick={reset}>清空</Button>
            <span style={{ color: '#999', fontSize: 12 }}>任填一项即可查询</span>
          </Space>
        </Form>
      </Card>

      {result && (
        <Card
          title={
            <Space>
              查询结果
              {result.queryType === 'code' && <Tag color="blue">按码查询</Tag>}
              {result.queryType === 'user' && <Tag>按用户编号</Tag>}
              {result.queryType === 'visitor' && <Tag>按访客 ID</Tag>}
              {result.queryType === 'order' && <Tag>按订单号</Tag>}
            </Space>
          }
          size="small"
        >
          {/* ---- 码信息 ---- */}
          {result.code && (
            <div style={{ marginBottom: 12 }}>
              <Space wrap>
                <span>查询码：<Typography.Text code style={{ fontFamily: 'monospace', fontWeight: 700 }}>{result.code}</Typography.Text></span>
                {result.codeType && <Tag color={result.codeType === 'invite' ? 'purple' : 'cyan'}>{CODE_TYPE_TEXT[result.codeType]}</Tag>}
                {result.card && (
                  <>
                    <Tag color="geekblue">物料卡池</Tag>
                    <Tag color={CARD_STATUS_TEXT[result.card.status]?.color}>{CARD_STATUS_TEXT[result.card.status]?.text}</Tag>
                    {result.card.claimed_at && <span style={{ color: '#999', fontSize: 12 }}>关联于 {ts2str(result.card.claimed_at)}</span>}
                  </>
                )}
              </Space>
              {!result.user && !result.card && (
                <Alert style={{ marginTop: 8 }} type="warning" showIcon message="未找到该码对应的用户或物料卡（请核对码是否正确）" />
              )}
              {!result.user && result.card && result.card.status === 'unclaimed' && (
                <Alert style={{ marginTop: 8 }} type="info" showIcon message="该物料卡尚未关联用户（预生成未领取）" />
              )}
            </div>
          )}

          {/* ---- 用户信息 ---- */}
          {result.user && (
            <>
              <Descriptions bordered size="small" column={3} title="用户">
                <Descriptions.Item label="用户编号">{result.user.user_id}</Descriptions.Item>
                <Descriptions.Item label="姓名">{result.user.name || '—'}</Descriptions.Item>
                <Descriptions.Item label="身份">
                  {result.user.distributor_tier ? (
                    <Tag color={TIER_COLOR[result.user.distributor_tier]}>{TIER_TEXT[result.user.distributor_tier]}</Tag>
                  ) : (
                    <Tag>普通用户</Tag>
                  )}
                </Descriptions.Item>
                <Descriptions.Item label="角色">{result.user.role_name || '—'}</Descriptions.Item>
                <Descriptions.Item label="手机号">{result.user.phone || '—'}</Descriptions.Item>
                <Descriptions.Item label="合作状态">
                  {result.user.cooperation_status === 'paused' ? <Tag color="orange">暂停推广</Tag> :
                    result.user.cooperation_status === 'terminated' ? <Tag color="red">已终止</Tag> :
                    <Tag color="green">合作中</Tag>}
                </Descriptions.Item>
                <Descriptions.Item label="物料码">
                  <span style={{ fontFamily: 'monospace' }}>{result.user.material_code || '—'}</span>
                </Descriptions.Item>
                <Descriptions.Item label="邀请码">
                  <span style={{ fontFamily: 'monospace' }}>{result.user.invite_code || '—'}</span>
                </Descriptions.Item>
                <Descriptions.Item label="注册时间">{ts2str(result.user.registered_at)}</Descriptions.Item>
              </Descriptions>

              {/* 该用户作为买家的购买归属 */}
              <Descriptions bordered size="small" column={2} title="购买归属（该用户作为买家）" style={{ marginTop: 12 }}>
                <Descriptions.Item label="归属人（码主）">
                  {result.buyerBinding ? (
                    <span>
                      {result.buyerBinding.inviter_user_id}
                      <span style={{ color: '#999', fontSize: 12 }}> · {result.buyerBinding.source_ref}</span>
                    </span>
                  ) : '—（无购买归属，下单不计佣）'}
                </Descriptions.Item>
                <Descriptions.Item label="绑定时间 / 到期">
                  {result.buyerBinding
                    ? `${ts2str(result.buyerBinding.bound_at)} · ${
                        result.buyerBinding.expires_at
                          ? `${ts2str(result.buyerBinding.expires_at)}${expired(result.buyerBinding.expires_at) ? '（已过期）' : ' 到期'}`
                          : '永久'
                      }`
                    : '—'}
                </Descriptions.Item>
              </Descriptions>

              {/* 分销上级 */}
              <Descriptions bordered size="small" column={2} title="分销关系" style={{ marginTop: 12 }}>
                <Descriptions.Item label="分销上级（邀请码主人）">
                  {result.distributorBinding ? result.distributorBinding.inviter_user_id : '—（无上级，一级或未绑定）'}
                </Descriptions.Item>
                <Descriptions.Item label="绑定时间 / 依据">
                  {result.distributorBinding
                    ? `${ts2str(result.distributorBinding.bound_at)} · ${result.distributorBinding.source_ref || '—'}`
                    : '—'}
                </Descriptions.Item>
              </Descriptions>

              {/* 下线（二级） */}
              {result.downlines?.length > 0 && (
                <>
                  <div style={{ marginTop: 16, fontWeight: 600 }}>下线（二级分佣用户，{result.downlines.length}）</div>
                  <Table
                    size="small"
                    style={{ marginTop: 8 }}
                    rowKey="id"
                    pagination={false}
                    dataSource={result.downlines}
                    columns={[
                      { title: '用户编号', dataIndex: 'user_id' },
                      { title: '姓名', dataIndex: 'user_name', render: (v: any) => v || '—' },
                      { title: '手机号', dataIndex: 'user_phone', render: (v: any) => v || '—' },
                      {
                        title: '身份', dataIndex: 'distributor_tier',
                        render: (t: string) => (t === 'l1' ? <Tag color="gold">一级</Tag> : t === 'l2' ? <Tag color="cyan">二级</Tag> : <Tag>普通</Tag>),
                      },
                      { title: '绑定时间', render: (_: any, r: any) => ts2str(r.bound_at) },
                      { title: '来源依据', dataIndex: 'source_ref', ellipsis: true },
                    ]}
                  />
                </>
              )}

              {/* 锁住的买家 */}
              {result.lockedBuyers?.length > 0 && (
                <>
                  <div style={{ marginTop: 16, fontWeight: 600 }}>锁住的买家（购买归属到该用户，{result.lockedBuyers.length}）</div>
                  <Table
                    size="small"
                    style={{ marginTop: 8 }}
                    rowKey="id"
                    pagination={{ pageSize: 10 }}
                    dataSource={result.lockedBuyers}
                    columns={[
                      { title: '买家编号', dataIndex: 'user_id' },
                      { title: '姓名', dataIndex: 'buyer_name', render: (v: any) => v || '—' },
                      { title: '手机号', dataIndex: 'buyer_phone', render: (v: any) => v || '—' },
                      { title: '绑定时间', render: (_: any, r: any) => ts2str(r.bound_at) },
                      {
                        title: '到期时间',
                        render: (_: any, r: any) =>
                          r.expires_at ? (
                            expired(r.expires_at) ? <Tag>已过期</Tag> : <span>{ts2str(r.expires_at)}</span>
                          ) : (
                            <Tag color="green">永久</Tag>
                          ),
                      },
                      { title: '来源依据', dataIndex: 'source_ref', ellipsis: true },
                    ]}
                  />
                </>
              )}

              {result.scanSummary && (
                <div style={{ marginTop: 12, color: '#666' }}>
                  该用户累计扫码事件 {result.scanSummary.totalScans} 次，去重访客 {result.scanSummary.totalVisitors} 人
                </div>
              )}
            </>
          )}

          {/* ---- 订单 ---- */}
          {result.order && (
            <div style={{ marginTop: 16 }}>
              <div style={{ fontWeight: 600, marginBottom: 8 }}>订单</div>
              <Space wrap>
                <Tag>订单 {result.order.order_no}</Tag>
                <Tag>买家 {result.order.user_id}</Tag>
                <Tag>实付 ¥{(result.order.paid_fen / 100).toFixed(2)}</Tag>
                <Tag>{result.order.valid_deal ? '有效成交' : '退款不计成交'}</Tag>
                <Tag>支付 {ts2str(result.order.paid_at)}</Tag>
              </Space>
              <div style={{ marginTop: 8 }}>
                {result.commissions?.length > 0 ? (
                  result.commissions.map((c: any) => (
                    <Tag key={c.id} color="blue" style={{ marginBottom: 4 }}>
                      {c.level === 1 ? 'L1 位' : 'L2 位'} · {c.beneficiary_user_id} · ¥{(c.amount_fen / 100).toFixed(2)} · {c.status}
                    </Tag>
                  ))
                ) : (
                  <Tag color="red">未计佣：{result.order.no_commission_reason || '无归属'}</Tag>
                )}
              </div>
            </div>
          )}

          {/* ---- 访客扫码记录 ---- */}
          {result.scanEvents?.length > 0 && (
            <>
              <div style={{ marginTop: 16, fontWeight: 600 }}>
                该访客的扫码记录（含注册前，按时间正序，{result.scanEvents.length} 条）
              </div>
              <Table
                size="small"
                style={{ marginTop: 8 }}
                rowKey="id"
                pagination={false}
                dataSource={result.scanEvents}
                columns={[
                  { title: '扫码时间', render: (_: any, r: any) => ts2str(r.ts) },
                  { title: '码', dataIndex: 'code', render: (v: string) => <span style={{ fontFamily: 'monospace' }}>{v}</span> },
                  { title: '码类型', dataIndex: 'code_type', render: (t: string) => (t === 'invite' ? <Tag color="purple">邀请码</Tag> : <Tag color="cyan">物料码</Tag>) },
                  { title: '码主', render: (_: any, r: any) => `${r.owner_name || r.owner_user_id || '—'}${r.owner_user_id ? `（${r.owner_user_id}）` : ''}` },
                ]}
              />
            </>
          )}

          {/* ---- 绑定尝试留痕 ---- */}
          {result.attempts?.length > 0 && (
            <>
              <div style={{ marginTop: 16, fontWeight: 600 }}>绑定尝试留痕（{result.attempts.length}）</div>
              <Table
                size="small"
                style={{ marginTop: 8 }}
                rowKey="id"
                pagination={{ pageSize: 10 }}
                dataSource={result.attempts}
                columns={[
                  { title: '时间', render: (_: any, r: any) => ts2str(r.created_at) },
                  { title: '类型', dataIndex: 'binding_type', render: (t: string) => (t === 'distributor' ? '分销关系' : '购买归属') },
                  { title: '对方（邀请人）', dataIndex: 'inviter_user_id' },
                  { title: '结果', dataIndex: 'result', render: (s: string) => ATTEMPT_RESULT_TEXT[s] ?? s },
                  { title: '说明', dataIndex: 'detail', ellipsis: true },
                ]}
              />
            </>
          )}

          {/* ---- 无结果兜底 ---- */}
          {!result.user && !result.order && !result.scanEvents?.length && !result.card && (
            <Alert style={{ marginTop: 8 }} type="warning" showIcon message="未查询到相关信息" />
          )}
        </Card>
      )}
    </div>
  );
}
