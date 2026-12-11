import { useEffect, useState } from 'react';
import {
  Table, Tag, Modal, Descriptions, Button, Select, Space, Input, App as AntApp, Timeline,
} from 'antd';
import { api, fen2yuan, ts2str, WITHDRAWAL_STATUS } from '../api';

export default function WithdrawalsPage() {
  const [rows, setRows] = useState<any[]>([]);
  const [status, setStatus] = useState<string>();
  const [detail, setDetail] = useState<any>(null);
  const { modal, message } = AntApp.useApp();

  const load = async () => {
    const params = new URLSearchParams();
    if (status) params.set('status', status);
    setRows(await api('GET', `/api/admin/withdrawals?${params}`));
  };
  useEffect(() => {
    load();
  }, [status]);

  const openDetail = async (id: number) => {
    setDetail(await api('GET', `/api/admin/withdrawals/${id}`));
  };

  const act = (id: number, action: string, body?: any) => {
    const labels: Record<string, string | undefined> = {
      approve: '审核通过？通过后进入转账处理中，等待发起打款。',
      reject: '驳回该申请？确认未打款后释放占用余额。',
      pay: '向微信零钱发起打款？禁止重复发款，结果以渠道查询为准。',
      query: '向支付渠道查询真实结果？结果不明不会自动退回余额。',
      resume: '复核通过后继续打款流程？',
      resolve: undefined,
    };
    if (action === 'resolve') return doResolve(id);
    modal.confirm({
      title: labels[action],
      onOk: async () => {
        try {
          const out = await api('POST', `/api/admin/withdrawals/${id}/${action}`, body ?? {});
          message.success(`当前状态：${WITHDRAWAL_STATUS[out.status] ?? out.status}`);
          openDetail(id);
          load();
        } catch (e: any) {
          message.error(e.message);
        }
      },
    });
  };

  const doResolve = (id: number) => {
    let result: 'success' | 'fail' = 'success';
    let detailText = '';
    Modal.confirm({
      title: '人工核验结果（结果不明时使用，须先向支付渠道核实）',
      content: (
        <Space direction="vertical" style={{ width: '100%', marginTop: 8 }}>
          <Select
            style={{ width: '100%' }}
            defaultValue="success"
            onChange={(v) => (result = v as 'success' | 'fail')}
            options={[
              { label: '确认已付款（打款成功）', value: 'success' },
              { label: '确认未付款（释放余额）', value: 'fail' },
            ]}
          />
          <Input placeholder="核验依据（渠道工单/回复等）" onChange={(e) => (detailText = e.target.value)} />
        </Space>
      ),
      onOk: async () => {
        const out = await api('POST', `/api/admin/withdrawals/${id}/resolve`, { result, detail: detailText });
        message.success(`当前状态：${WITHDRAWAL_STATUS[out.status] ?? out.status}`);
        openDetail(id);
        load();
      },
    });
  };

  const reject = (id: number) => {
    let reason = '';
    Modal.confirm({
      title: '驳回提现申请',
      content: (
        <Input placeholder="驳回原因（导游可见）" onChange={(e) => (reason = e.target.value)} style={{ marginTop: 8 }} />
      ),
      onOk: async () => {
        const out = await api('POST', `/api/admin/withdrawals/${id}/reject`, { reason: reason || '驳回（未提供原因）' });
        message.success('已驳回并释放余额');
        openDetail(id);
        load();
      },
    });
  };

  return (
    <div>
      <Space style={{ marginBottom: 12 }}>
        <Select
          style={{ width: 200 }}
          allowClear
          placeholder="状态筛选"
          value={status}
          onChange={setStatus}
          options={Object.entries(WITHDRAWAL_STATUS).map(([v, s]) => ({ label: s.text, value: v }))}
        />
      </Space>
      <Table
        rowKey="id"
        size="small"
        dataSource={rows}
        onRow={(r) => ({ onClick: () => openDetail(r.id), style: { cursor: 'pointer' } })}
        columns={[
          { title: '申请号', dataIndex: 'withdraw_no' },
          { title: '导游', render: (_, r) => `${r.guide_no} ${r.guide_name}` },
          { title: '金额（元）', render: (_, r) => fen2yuan(r.amount_fen) },
          {
            title: '收款身份',
            render: (_, r) =>
              r.wx_openid
                ? `${r.wx_name ?? ''}（${String(r.wx_openid).slice(0, 6)}****${String(r.wx_openid).slice(-4)}）`
                : `${r.guide_phone}（未绑微信）`,
          },
          {
            title: '状态',
            dataIndex: 'status',
            render: (s) => <Tag color={WITHDRAWAL_STATUS[s]?.color}>{WITHDRAWAL_STATUS[s]?.text}</Tag>,
          },
          { title: '支付请求号', dataIndex: 'payment_no', render: (v) => v || '-' },
          { title: '失败/驳回原因', dataIndex: 'reject_reason', render: (v) => v || '-' },
          { title: '申请时间', render: (_, r) => ts2str(r.created_at) },
        ]}
      />

      <Modal
        open={!!detail}
        onCancel={() => setDetail(null)}
        footer={null}
        width={680}
        title={detail ? `提现 ${detail.withdraw_no}` : ''}
        destroyOnClose
      >
        {detail && (
          <div>
            <Descriptions bordered size="small" column={2}>
              <Descriptions.Item label="导游">{detail.guide_no} {detail.guide_name}</Descriptions.Item>
              <Descriptions.Item label="金额（元）">{fen2yuan(detail.amount_fen)}</Descriptions.Item>
              <Descriptions.Item label="状态">
                <Tag color={WITHDRAWAL_STATUS[detail.status]?.color}>{WITHDRAWAL_STATUS[detail.status]?.text}</Tag>
              </Descriptions.Item>
              <Descriptions.Item label="支付请求号">{detail.payment_no || '—'}</Descriptions.Item>
              <Descriptions.Item label="审核人">{detail.reviewed_by || '—'}</Descriptions.Item>
              <Descriptions.Item label="申请时间">{ts2str(detail.created_at)}</Descriptions.Item>
              <Descriptions.Item label="备注">{detail.note || '—'}</Descriptions.Item>
              <Descriptions.Item label="失败/驳回原因">{detail.reject_reason || '—'}</Descriptions.Item>
            </Descriptions>

            <Space style={{ marginTop: 12 }} wrap>
              {detail.status === 'reviewing' && (
                <>
                  <Button type="primary" onClick={() => act(detail.id, 'approve')}>审核通过</Button>
                  <Button danger onClick={() => reject(detail.id)}>驳回</Button>
                </>
              )}
              {(detail.status === 'transferring' || detail.status === 'on_hold') && (
                <>
                  <Button type="primary" onClick={() => act(detail.id, 'pay')}>发起打款</Button>
                  <Button danger onClick={() => reject(detail.id)}>驳回（释放余额）</Button>
                  {detail.status === 'on_hold' && (
                    <Button onClick={() => act(detail.id, 'resume')}>复核继续</Button>
                  )}
                </>
              )}
              {detail.status === 'unknown' && (
                <>
                  <Button onClick={() => act(detail.id, 'query')}>查询渠道结果</Button>
                  <Button onClick={() => doResolve(detail.id)}>人工核验</Button>
                </>
              )}
            </Space>

            {detail.transfers?.length > 0 && (
              <>
                <div style={{ marginTop: 16, fontWeight: 600 }}>打款凭据（申请 / 打款 / 查询可互查）</div>
                <Timeline
                  style={{ marginTop: 8 }}
                  items={detail.transfers.map((t: any) => ({
                    color: t.result === 'success' ? 'green' : t.result === 'fail' ? 'red' : 'orange',
                    children: (
                      <div>
                        <div>
                          [{t.action}] {t.result} · {t.detail}
                        </div>
                        <div style={{ color: '#999', fontSize: 12 }}>
                          {ts2str(t.created_at)} · {t.operator} · 支付请求号 {t.payment_no || '—'}
                        </div>
                      </div>
                    ),
                  }))}
                />
              </>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
