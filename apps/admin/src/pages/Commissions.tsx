import { useEffect, useState } from 'react';
import { Table, Tag, Button, Select, Space, App as AntApp, Alert } from 'antd';
import { api, fen2yuan, ts2str, COMMISSION_EVENT_TYPE } from '../api';

export default function CommissionsPage() {
  const [rows, setRows] = useState<any[]>([]);
  const [guideId, setGuideId] = useState<string>();
  const [guides, setGuides] = useState<any[]>([]);
  const { modal, message } = AntApp.useApp();

  const load = async () => {
    const params = new URLSearchParams();
    if (guideId) params.set('guideId', guideId);
    setRows(await api('GET', `/api/admin/commissions?${params}`));
  };
  useEffect(() => {
    api('GET', '/api/admin/guides').then(setGuides).catch(() => {});
  }, []);
  useEffect(() => {
    load();
  }, [guideId]);

  const runSettlement = () => {
    modal.confirm({
      title: '运行结算扫描？',
      content: '等待期满、权益开通、渠道结算、无处理中售后的待结算佣金将转入可提现。',
      onOk: async () => {
        const r = await api('POST', '/api/admin/settlement/run', {});
        message.success(`本次结算 ${r.settled} 笔`);
        load();
      },
    });
  };

  const riskOp = (id: number, op: 'risk-freeze' | 'risk-unfreeze') => {
    modal.confirm({
      title: op === 'risk-freeze' ? '风险冻结该佣金？' : '解除风险冻结？',
      content: op === 'risk-freeze' ? '冻结期间不结算、不可提现，需人工解除。' : '解冻后恢复冻结前状态并重新评估结算。',
      onOk: async () => {
        const out = await api('POST', `/api/admin/commissions/${id}/${op}`, {});
        message.success(`当前状态：${out.status}`);
        load();
      },
    });
  };

  return (
    <div>
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 12 }}
        message="一切变动只增不改：冻结/解冻/撤销/抵扣都新增流水；此处为佣金流水（含人工调整），订单、佣金、申请、打款凭据可互查。"
      />
      <Space style={{ marginBottom: 12 }}>
        <Select
          style={{ width: 200 }}
          allowClear
          placeholder="按导游筛选"
          value={guideId}
          onChange={setGuideId}
          options={guides.map((g) => ({ label: `${g.guide_no} ${g.display_name}`, value: String(g.id) }))}
        />
        <Button type="primary" onClick={runSettlement}>
          运行结算扫描
        </Button>
      </Space>
      <Table
        rowKey="id"
        size="small"
        dataSource={rows}
        pagination={{ pageSize: 50 }}
        columns={[
          { title: '流水号', dataIndex: 'id' },
          { title: '时间', render: (_, r) => ts2str(r.created_at) },
          { title: '导游ID', dataIndex: 'guide_id' },
          { title: '订单号', dataIndex: 'order_no' },
          {
            title: '类型',
            dataIndex: 'type',
            render: (t) => <Tag>{COMMISSION_EVENT_TYPE[t] ?? t}</Tag>,
          },
          { title: '金额（元）', render: (_, r) => fen2yuan(r.amount_fen) },
          { title: '说明', dataIndex: 'reason' },
          { title: '关联', render: (_, r) => (r.ref_type ? `${r.ref_type}#${r.ref_id ?? ''}` : '-') },
          { title: '操作者', dataIndex: 'operator' },
        ]}
      />
    </div>
  );
}
