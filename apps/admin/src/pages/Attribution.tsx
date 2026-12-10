import { useState } from 'react';
import { Card, Form, Input, Button, Descriptions, Tag, Table, App as AntApp, Alert } from 'antd';
import { api, ts2str } from '../api';

export default function AttributionPage() {
  const [form] = Form.useForm();
  const [result, setResult] = useState<any>(null);
  const [bindForm] = Form.useForm();
  const { message } = AntApp.useApp();

  const search = async (v: any) => {
    const params = new URLSearchParams();
    if (v.userId) params.set('userId', v.userId);
    if (v.orderNo) params.set('orderNo', v.orderNo);
    if (v.guideId) params.set('guideId', v.guideId);
    if (v.visitorId) params.set('visitorId', v.visitorId);
    const r = await api('GET', `/api/admin/attribution?${params}`);
    setResult(r);
  };

  const manualBind = async (v: any) => {
    try {
      const r = await api('POST', '/api/admin/bindings', {
        userId: v.userId,
        guideId: Number(v.guideId),
        reason: v.reason,
      });
      if (r.created) {
        message.success('已补录归属');
      } else {
        message.warning(`该用户已有绑定（${r.binding?.guide_no}），按首次归属保留，本次仅留痕`);
      }
      bindForm.resetFields();
    } catch (e: any) {
      message.error(e.message);
    }
  };

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
      <Card title="归属查询（按用户 / 访客 / 订单 / 导游）" size="small">
        <Form form={form} layout="vertical" onFinish={search}>
          <Form.Item name="userId" label="用户内部编号">
            <Input placeholder="如 u-001" />
          </Form.Item>
          <Form.Item name="visitorId" label="访客 ID（查注册前扫码记录 / 争议处理）">
            <Input placeholder="如 v-001（听着游埋点匿名访客 ID）" />
          </Form.Item>
          <Form.Item name="orderNo" label="订单号">
            <Input placeholder="如 DEMO-1001" />
          </Form.Item>
          <Form.Item name="guideId" label="导游 ID（数字）">
            <Input placeholder="如 1" />
          </Form.Item>
          <Button type="primary" htmlType="submit">
            查询
          </Button>
        </Form>
      </Card>

      <Card title="归属留痕修正（仅允许补录未绑定用户）" size="small">
        <Alert
          type="warning"
          showIcon
          message="历史来源不删除、不覆盖；已绑定用户改绑一律拒绝并留痕。"
          style={{ marginBottom: 12 }}
        />
        <Form form={bindForm} layout="vertical" onFinish={manualBind}>
          <Form.Item name="userId" label="用户内部编号" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="guideId" label="导游 ID（数字）" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="reason" label="补录依据（必填）" rules={[{ required: true }]}>
            <Input.TextArea rows={2} />
          </Form.Item>
          <Button htmlType="submit">补录归属</Button>
        </Form>
      </Card>

      {result && (
        <Card title="查询结果" size="small" style={{ gridColumn: '1 / -1' }}>
          {result.binding ? (
            <Descriptions bordered size="small" column={3}>
              <Descriptions.Item label="用户">{result.binding.user_id}</Descriptions.Item>
              <Descriptions.Item label="归属导游">
                {result.binding.guide_no}（ID {result.binding.guide_id}）
              </Descriptions.Item>
              <Descriptions.Item label="来源">{result.binding.source_type === 'scan' ? '扫码' : '后台补录'}</Descriptions.Item>
              <Descriptions.Item label="首次来源时间">{ts2str(result.binding.first_source_at)}</Descriptions.Item>
              <Descriptions.Item label="正式绑定时间">{ts2str(result.binding.bound_at)}</Descriptions.Item>
              <Descriptions.Item label="依据">{result.binding.source_ref}</Descriptions.Item>
            </Descriptions>
          ) : (
            <Alert type="warning" message="未查询到归属绑定" />
          )}

          {result.order && (
            <div style={{ marginTop: 12 }}>
              <Tag>订单 {result.order.order_no}</Tag>
              <Tag>实付 ¥{(result.order.paid_fen / 100).toFixed(2)}</Tag>
              <Tag>{result.order.valid_deal ? '有效成交' : '退款不计成交'}</Tag>
              {result.commission ? (
                <Tag color="blue">
                  佣金 ¥{(result.commission.amount_fen / 100).toFixed(2)} · {result.commission.status}
                </Tag>
              ) : (
                <Tag color="red">未计佣：{result.order.no_commission_reason || '无归属'}</Tag>
              )}
            </div>
          )}

          {result.attempts?.length > 0 && (
            <Table
              size="small"
              style={{ marginTop: 12 }}
              rowKey="id"
              pagination={false}
              dataSource={result.attempts}
              columns={[
                { title: '时间', render: (_: any, r: any) => ts2str(r.created_at) },
                { title: '尝试导游', dataIndex: 'guide_id' },
                { title: '结果', dataIndex: 'result' },
                { title: '说明', dataIndex: 'detail' },
              ]}
            />
          )}

          {result.scanEvents?.length > 0 && (
            <>
              <div style={{ marginTop: 16, fontWeight: 600 }}>
                该访客的扫码记录（含注册前，按时间正序）
              </div>
              <Table
                size="small"
                style={{ marginTop: 8 }}
                rowKey="id"
                pagination={false}
                dataSource={result.scanEvents}
                columns={[
                  { title: '扫码时间', render: (_: any, r: any) => ts2str(r.ts) },
                  { title: '导游码', dataIndex: 'code' },
                  {
                    title: '导游',
                    render: (_: any, r: any) =>
                      `${r.guide_no ?? '-'} ${r.guide_name ?? ''}${r.guide_status === 'terminated' ? '（已终止）' : ''}`,
                  },
                ]}
              />
              {!result.binding && (
                <div style={{ marginTop: 8, color: '#999', fontSize: 12 }}>
                  该访客尚未注册或注册时未关联此访客 ID，暂无归属绑定；注册后可通过用户内部编号查询。
                </div>
              )}
            </>
          )}

          {result.scanSummary && (
            <div style={{ marginTop: 12, color: '#666' }}>
              该导游累计扫码 {result.scanSummary.totalScans} 次，去重访客 {result.scanSummary.totalVisitors} 人
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
