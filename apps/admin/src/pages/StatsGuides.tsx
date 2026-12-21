import { useEffect, useState } from 'react';
import { Table, Segmented, Button, Tag, App as AntApp, Alert } from 'antd';
import { api, fen2yuan } from '../api';

// 数据与导出：分佣用户维度统计 + CSV 导出（受权限控制：财务/管理员）
export default function StatsGuidesPage() {
  const [range, setRange] = useState<'today' | 'last7' | 'total'>('last7');
  const [rows, setRows] = useState<any[]>([]);
  const { message } = AntApp.useApp();

  const load = async () => setRows(await api('GET', `/api/admin/stats/users?range=${range}`));
  useEffect(() => {
    load();
  }, [range]);

  const download = (kind: 'orders' | 'commissions') => {
    const token = localStorage.getItem('guideHubAdminToken');
    fetch(`/api/admin/export/${kind}.csv?range=${range}`, {
      headers: { authorization: `Bearer ${token}` },
    })
      .then(async (res) => {
        if (!res.ok) {
          const j = await res.json().catch(() => null);
          throw new Error(j?.message || `HTTP ${res.status}`);
        }
        return res.blob();
      })
      .then((blob) => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${kind}.csv`;
        a.click();
        URL.revokeObjectURL(url);
      })
      .catch((e) => message.error(`导出失败：${e.message}（需财务或管理员权限）`));
  };

  return (
    <div>
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 12 }}
        message="数据口径与工作台一致：扫码访客按用户×访客×日去重；导出受权限控制（财务/管理员）。"
      />
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 12 }}>
        <Segmented
          options={[
            { label: '今日', value: 'today' },
            { label: '近7日', value: 'last7' },
            { label: '累计', value: 'total' },
          ]}
          value={range}
          onChange={(v) => setRange(v as any)}
        />
        <div>
          导出：
          <Button size="small" onClick={() => download('orders')} style={{ marginLeft: 8 }}>订单及计佣</Button>
          <Button size="small" onClick={() => download('commissions')} style={{ marginLeft: 8 }}>佣金流水</Button>
        </div>
      </div>
      <Table
        rowKey="userId"
        size="small"
        dataSource={rows}
        pagination={{ pageSize: 20, showTotal: (t: number) => `共 ${t} 个用户` }}
        columns={[
          { title: '用户编号', dataIndex: 'userId' },
          { title: '姓名', dataIndex: 'name', render: (v: any) => v || '—' },
          {
            title: '身份', dataIndex: 'tier', width: 90,
            render: (t: string) =>
              t === 'l1' ? <Tag color="gold">一级</Tag> : t === 'l2' ? <Tag color="cyan">二级</Tag> : <Tag>普通</Tag>,
          },
          { title: '扫码访客', dataIndex: 'scanVisitors' },
          { title: '新增注册', dataIndex: 'registrations' },
          { title: '下线/锁客', render: (_, r) => `${r.downlineCount ?? 0} / ${r.buyerCount ?? 0}` },
          { title: '支付笔数', dataIndex: 'payCount' },
          { title: '有效成交', render: (_, r) => `${r.validDealCount} 笔 / ¥${fen2yuan(r.validDealFen)}` },
          { title: '退款', render: (_, r) => `${r.refundCount} 笔 / ¥${fen2yuan(r.refundFen)}` },
          { title: '开始收听', dataIndex: 'listeningCount' },
          {
            title: '资金池',
            render: (_, r) => {
              const b = r.balances ?? {};
              return (
                <span style={{ fontSize: 12 }}>
                  待结算 ¥{fen2yuan(b.pending_settle_fen)} · 分账中 ¥{fen2yuan(b.sharing_fen)} · 已分账 ¥{fen2yuan(b.shared_fen)} · 冻结 ¥{fen2yuan(b.frozen_fen)} · 待抵扣 ¥{fen2yuan(b.pending_deduct_fen)}
                </span>
              );
            },
          },
        ]}
      />
    </div>
  );
}
