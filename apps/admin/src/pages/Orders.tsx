import { useEffect, useState } from 'react';
import { Table, Tag, Modal, Descriptions, Button, Select, Space, App as AntApp } from 'antd';
import { api, fen2yuan, ts2str, ORDER_TYPE_TEXT, COMMISSION_STATUS } from '../api';

export default function OrdersPage() {
  const [rows, setRows] = useState<any[]>([]);
  const [status, setStatus] = useState<string>('all');
  const [detail, setDetail] = useState<any>(null);
  const { message } = AntApp.useApp();

  const load = async () => setRows(await api('GET', `/api/admin/orders?status=${status}`));
  useEffect(() => {
    load();
  }, [status]);

  const markFlag = async (orderNo: string, flag: string) => {
    await api('PATCH', `/api/admin/orders/${orderNo}`, { flag });
    message.success('已更新');
    const d = await api('GET', `/api/admin/orders/${orderNo}`);
    setDetail(d);
    load();
  };

  return (
    <div>
      <Space style={{ marginBottom: 12 }}>
        <Select
          style={{ width: 200 }}
          value={status}
          onChange={setStatus}
          options={[
            { label: '全部', value: 'all' },
            { label: '待结算', value: 'pending_settle' },
            { label: '分账中', value: 'sharing' },
            { label: '已分账', value: 'shared' },
            { label: '分账失败', value: 'share_failed' },
            { label: '冻结', value: 'frozen' },
            { label: '已撤销', value: 'revoked' },
            { label: '待抵扣', value: 'pending_deduct' },
            { label: '未归属', value: 'unattributed' },
            { label: '退款不计成交', value: 'refunded' },
          ]}
        />
      </Space>
      <Table
        rowKey="order_no"
        size="small"
        dataSource={rows}
        onRow={(r) => ({ onClick: () => setDetail(r), style: { cursor: 'pointer' } })}
        columns={[
          { title: '订单号', dataIndex: 'order_no' },
          { title: '受益用户', render: (_, r) => r.beneficiary_user_id ?? <Tag>无</Tag> },
          { title: '级别', render: (_, r) => (r.level === 1 ? '一级' : r.level === 2 ? '二级' : '-') },
          { title: '商品', render: (_, r) => `${ORDER_TYPE_TEXT[r.order_type] ?? r.order_type} ${r.goods_name}` },
          { title: '实付（元）', render: (_, r) => fen2yuan(r.paid_fen) },
          { title: '佣金（元）', render: (_, r) => (r.commission_fen != null ? fen2yuan(r.commission_fen) : '-') },
          {
            title: '佣金状态',
            dataIndex: 'commission_status',
            render: (s, r) =>
              s ? <Tag color={COMMISSION_STATUS[s]?.color}>{COMMISSION_STATUS[s]?.text}</Tag> : <Tag title={r.no_commission_reason}>未计佣</Tag>,
          },
          { title: '有效成交', render: (_, r) => (r.valid_deal ? <Tag color="green">是</Tag> : <Tag color="red">否</Tag>) },
          { title: '支付时间', render: (_, r) => ts2str(r.paid_at) },
        ]}
      />

      <Modal
        open={!!detail}
        onCancel={() => setDetail(null)}
        footer={null}
        width={720}
        title={detail ? `订单 ${detail.order_no}` : ''}
        destroyOnClose
      >
        {detail && <OrderDetail orderNo={detail.order_no} onMark={markFlag} />}
      </Modal>
    </div>
  );
}

function OrderDetail({ orderNo, onMark }: { orderNo: string; onMark: (o: string, f: string) => void }) {
  const [data, setData] = useState<any>(null);
  useEffect(() => {
    api('GET', `/api/admin/orders/${orderNo}`).then(setData);
  }, [orderNo]);
  if (!data) return null;
  const o = data.order;
  const c = data.commission;
  return (
    <div>
      <Descriptions bordered size="small" column={2}>
        <Descriptions.Item label="受益用户">
          {(data.commissions ?? []).map((c: any) => `${c.beneficiary_user_id}（${c.level === 1 ? '一级' : '二级'}）`).join('、') || '无'}
        </Descriptions.Item>
        <Descriptions.Item label="用户内部编号">{o.user_id}</Descriptions.Item>
        <Descriptions.Item label="商品">
          {ORDER_TYPE_TEXT[o.order_type]} {o.goods_name} {o.scenic_name && `· ${o.scenic_name}`}
        </Descriptions.Item>
        <Descriptions.Item label="支付渠道">{o.channel}</Descriptions.Item>
        <Descriptions.Item label="实付（元）">{fen2yuan(o.paid_fen)}</Descriptions.Item>
        <Descriptions.Item label="退款（元）">{fen2yuan(o.refund_fen)}</Descriptions.Item>
        <Descriptions.Item label="权益开通">{o.benefit_opened ? '✅' : '❌'}</Descriptions.Item>
        <Descriptions.Item label="渠道结算">{o.channel_settled ? '✅' : '❌'}</Descriptions.Item>
        <Descriptions.Item label="开始收听">{o.listening_started ? '✅' : '❌'}</Descriptions.Item>
        <Descriptions.Item label="有效成交">{o.valid_deal ? '是' : '否（退款）'}</Descriptions.Item>
        <Descriptions.Item label="支付时间">{ts2str(o.paid_at)}</Descriptions.Item>
        <Descriptions.Item label="未计佣原因">{o.no_commission_reason || '—'}</Descriptions.Item>
      </Descriptions>

      {c ? (
        <Descriptions bordered size="small" column={2} style={{ marginTop: 12 }} title="佣金">
          <Descriptions.Item label="计佣基数（元）">{fen2yuan(c.base_fen)}</Descriptions.Item>
          <Descriptions.Item label="比例">{(c.level_bps / 100).toFixed(0)}%</Descriptions.Item>
          <Descriptions.Item label="佣金（元）">{fen2yuan(c.amount_fen)}</Descriptions.Item>
          <Descriptions.Item label="状态">
            <Tag color={COMMISSION_STATUS[c.status]?.color}>{COMMISSION_STATUS[c.status]?.text}</Tag>
            {c.frozen_reason === 'after_sale' && '（售后）'}
            {c.frozen_reason === 'risk' && '（风控）'}
          </Descriptions.Item>
          <Descriptions.Item label="预计可结算时间">{ts2str(c.expected_settle_at)}</Descriptions.Item>
          <Descriptions.Item label="待抵扣剩余（元）">{fen2yuan(c.deduct_left_fen)}</Descriptions.Item>
        </Descriptions>
      ) : (
        <div style={{ marginTop: 12 }}>
          <Tag color="red">未计佣：{o.no_commission_reason || '无归属绑定'}</Tag>
        </div>
      )}

      <Space style={{ marginTop: 12 }}>
        {!o.benefit_opened && <Button size="small" onClick={() => onMark(o.order_no, 'benefit_opened')}>标记权益已开通</Button>}
        {!o.channel_settled && <Button size="small" onClick={() => onMark(o.order_no, 'channel_settled')}>标记渠道已结算</Button>}
        {!o.listening_started && <Button size="small" onClick={() => onMark(o.order_no, 'listening_started')}>标记已开始收听</Button>}
      </Space>
    </div>
  );
}
