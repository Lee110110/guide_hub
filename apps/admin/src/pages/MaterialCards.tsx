import { useEffect, useState } from 'react';
import { Table, Button, Modal, Form, Input, InputNumber, Select, Tag, App as AntApp, Space, Alert, Popconfirm } from 'antd';
import { PlusOutlined, DownloadOutlined } from '@ant-design/icons';
import { api, ts2str, getToken } from '../api';

// 物料卡：预生成码池（批次）、卡片 SVG 下载（二维码+物料码）、zip 批量导出、作废
export default function MaterialCardsPage() {
  const [batches, setBatches] = useState<any[]>([]);
  const [batchId, setBatchId] = useState<number | undefined>(undefined);
  const [status, setStatus] = useState<string | undefined>(undefined);
  const [cards, setCards] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [form] = Form.useForm();
  const { message, modal } = AntApp.useApp();

  const loadBatches = async () => {
    const rows = await api('GET', '/api/admin/material-cards/batches');
    setBatches(rows ?? []);
    if (!batchId && rows?.length) setBatchId(rows[0].id);
  };
  const loadCards = async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (batchId) params.set('batchId', String(batchId));
      if (status) params.set('status', status);
      setCards(await api('GET', `/api/admin/material-cards?${params}`));
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { loadBatches(); }, []);
  useEffect(() => { loadCards(); }, [batchId, status]);

  const createBatch = async () => {
    const v = await form.validateFields();
    setCreating(true);
    try {
      const r = await api('POST', '/api/admin/material-cards/batches', {
        title: v.title,
        count: v.count,
        note: v.note || '',
      });
      setOpen(false);
      form.resetFields();
      message.success(`批次「${v.title}」已生成 ${r.count} 张物料卡`);
      setBatchId(r.batch.id);
      await loadBatches();
    } catch (e: any) {
      message.error(e.message);
    } finally {
      setCreating(false);
    }
  };

  /** 带认证头下载二进制（SVG / zip） */
  const downloadBlob = async (path: string, fallbackName: string) => {
    setDownloading(true);
    try {
      const res = await fetch(path, { headers: { authorization: `Bearer ${getToken()}` } });
      if (!res.ok) {
        const j = await res.json().catch(() => null);
        throw new Error(j?.message || `HTTP ${res.status}`);
      }
      const blob = await res.blob();
      let name = fallbackName;
      const cd = res.headers.get('content-disposition') || '';
      const star = cd.match(/filename\*=UTF-8''([^;]+)/);
      const plain = cd.match(/filename="?([^";]+)"?/);
      if (star) name = decodeURIComponent(star[1]);
      else if (plain) name = plain[1];
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e: any) {
      message.error(`下载失败：${e.message}`);
    } finally {
      setDownloading(false);
    }
  };

  const downloadBatchZip = () => {
    if (!batchId) return message.warning('请先选择批次');
    downloadBlob(`/api/admin/material-cards/batches/${batchId}/cards.zip`, `物料卡批次-${batchId}.zip`);
  };

  const downloadCard = (c: any) => {
    downloadBlob(`/api/admin/material-cards/${c.id}/card.svg`, `card-${c.code}.svg`);
  };

  const voidCard = async (c: any) => {
    try {
      await api('POST', `/api/admin/material-cards/${c.id}/void`, {});
      message.success('已作废');
      loadCards();
      loadBatches();
    } catch (e: any) {
      message.error(e.message);
    }
  };

  const currentBatch = batches.find((b) => b.id === batchId);

  return (
    <div>
      <Alert
        type="info" showIcon style={{ marginBottom: 12 }}
        message="预生成无主物料码：批量下载卡片（二维码 + 物料码字符串）用于印刷；司机在【地推申请 H5】提交姓名/手机号/物料码，管理员在【申请审批】通过后，该码自动关联到司机并成为其物料码。"
      />
      <Space wrap style={{ marginBottom: 16 }}>
        <Button type="primary" icon={<PlusOutlined />} onClick={() => { form.resetFields(); setOpen(true); }}>
          预生成批次
        </Button>
        <Select
          style={{ width: 300 }}
          value={batchId}
          onChange={setBatchId}
          placeholder="选择批次"
          options={batches.map((b) => ({
            value: b.id,
            label: `${b.title}（已关联 ${b.claimed_count ?? 0}/${b.count}）`,
          }))}
        />
        <Select
          allowClear
          placeholder="状态"
          style={{ width: 130 }}
          value={status}
          onChange={setStatus}
          options={[
            { label: '未关联', value: 'unclaimed' },
            { label: '已关联', value: 'claimed' },
            { label: '已作废', value: 'disabled' },
          ]}
        />
        <Button icon={<DownloadOutlined />} loading={downloading} onClick={downloadBatchZip} disabled={!currentBatch}>
          批量下载本批（zip）
        </Button>
      </Space>

      {currentBatch && (
        <div style={{ marginBottom: 12, color: '#666', fontSize: 13 }}>
          批次「{currentBatch.title}」· 总数 {currentBatch.count} · 已关联 {currentBatch.claimed_count ?? 0} · 未关联{' '}
          {currentBatch.unclaimed_count ?? 0} · 作废 {currentBatch.disabled_count ?? 0}
          {currentBatch.note ? ` · 备注：${currentBatch.note}` : ''}
          <span style={{ color: '#999' }}>（创建于 {ts2str(currentBatch.created_at)}）</span>
        </div>
      )}

      <Table
        rowKey="id"
        size="small"
        loading={loading}
        dataSource={cards}
        pagination={{ pageSize: 20, showTotal: (t: number) => `共 ${t} 张` }}
        columns={[
          { title: '物料码', dataIndex: 'code', width: 150, render: (v: string) => <span style={{ fontFamily: 'monospace', fontWeight: 700 }}>{v}</span> },
          {
            title: '状态', dataIndex: 'status', width: 100,
            render: (s: string) =>
              s === 'unclaimed' ? <Tag>未关联</Tag> : s === 'claimed' ? <Tag color="green">已关联</Tag> : <Tag color="red">已作废</Tag>,
          },
          {
            title: '归属司机', width: 200,
            render: (_: any, r: any) =>
              r.owner_user_id ? (
                <span>
                  {r.owner_name || r.owner_phone || r.owner_user_id}
                  <span style={{ color: '#999', fontSize: 12 }}>（{r.owner_user_id}）</span>
                </span>
              ) : '—',
          },
          { title: '批次', dataIndex: 'batch_title', width: 140, ellipsis: true },
          { title: '领取时间', width: 150, render: (_: any, r: any) => (r.claimed_at ? ts2str(r.claimed_at) : '—') },
          {
            title: '操作', width: 160,
            render: (_: any, r: any) => (
              <>
                <Button size="small" icon={<DownloadOutlined />} onClick={() => downloadCard(r)} style={{ marginRight: 4 }}>
                  下载卡片
                </Button>
                {r.status === 'unclaimed' && (
                  <Popconfirm title={`作废物料卡 ${r.code}？作废后不可再用`} onConfirm={() => voidCard(r)}>
                    <Button size="small" danger>作废</Button>
                  </Popconfirm>
                )}
              </>
            ),
          },
        ]}
      />

      <Modal
        title="预生成物料卡批次"
        open={open}
        onCancel={() => setOpen(false)}
        onOk={createBatch}
        confirmLoading={creating}
        okText="生成"
        destroyOnClose
      >
        <Form form={form} layout="vertical" initialValues={{ count: 100 }}>
          <Form.Item name="title" label="标题（批次名，如：网约车渠道第一批）" rules={[{ required: true, message: '请填写批次标题' }]}>
            <Input maxLength={40} placeholder="如：网约车渠道第一批" />
          </Form.Item>
          <Form.Item name="count" label="数量（1-1000）" rules={[{ required: true, type: 'number', min: 1, max: 1000 }]}>
            <InputNumber min={1} max={1000} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="note" label="备注">
            <Input.TextArea rows={2} maxLength={200} placeholder="选填，如：印刷规格、发放对象" />
          </Form.Item>
          <div style={{ color: '#999', fontSize: 12 }}>
            生成后码为「未关联」状态，可在列表下载卡片 SVG（二维码 + 物料码）。只有未关联的卡可作废。
          </div>
        </Form>
      </Modal>
    </div>
  );
}
