import { useEffect, useState } from 'react';
import { Table } from 'antd';
import { api, ts2str } from '../api';

export default function AuditLogsPage() {
  const [rows, setRows] = useState<any[]>([]);
  useEffect(() => {
    api('GET', '/api/admin/audit-logs').then(setRows);
  }, []);
  return (
    <Table
      rowKey="id"
      size="small"
      dataSource={rows}
      pagination={{ pageSize: 50 }}
      columns={[
        { title: '时间', render: (_, r) => ts2str(r.created_at) },
        { title: '操作人', dataIndex: 'operator' },
        { title: '角色', dataIndex: 'role' },
        { title: '动作', dataIndex: 'action' },
        { title: '对象', dataIndex: 'target' },
        { title: '详情', dataIndex: 'detail', ellipsis: true },
      ]}
    />
  );
}
