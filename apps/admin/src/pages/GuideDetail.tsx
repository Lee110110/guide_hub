import { useEffect, useState } from 'react';
import {
  Card, Descriptions, Tag, Button, Modal, Form, Input, App as AntApp, Table, Space, Image, Alert,
} from 'antd';
import { useParams, useNavigate } from 'react-router-dom';
import { api, fen2yuan, ts2str, GUIDE_STATUS } from '../api';

export default function GuideDetailPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const { modal, message } = AntApp.useApp();
  const [data, setData] = useState<any>(null);
  const [statusForm] = Form.useForm();
  const [editForm] = Form.useForm();

  const load = async () => {
    const d = await api('GET', `/api/admin/guides/${id}`);
    setData(d);
    editForm.setFieldsValue({
      displayName: d.guide.display_name,
      phone: d.guide.phone,
      scenicAreas: JSON.parse(d.guide.scenic_areas || '[]').join(', '),
      operatorName: d.guide.operator_name,
    });
  };
  useEffect(() => {
    load();
  }, [id]);

  if (!data) return null;
  const g = data.guide;
  const bal = data.balances ?? {};

  const changeStatus = () => {
    const v = statusForm.getFieldsValue();
    modal.confirm({
      title: `确认${v.to === 'active' ? '恢复合作' : v.to === 'paused' ? '暂停新增推广' : '终止合作'}？`,
      content: v.to === 'terminated' ? '终止为终态；历史佣金继续结算，是否保留提现权限可在下方勾选。' : '',
      onOk: async () => {
        await api('POST', `/api/admin/guides/${id}/status`, v);
        message.success('状态已变更');
        load();
      },
    });
  };

  const resetPassword = () => {
    modal.confirm({
      title: '重置初始密码？',
      onOk: async () => {
        const r = await api('POST', `/api/admin/guides/${id}/reset-password`, {});
        modal.success({
          title: '已重置',
          content: (
            <div>
              账号 <b>{r.username}</b> 新初始密码：
              <b style={{ color: '#fa541c' }}>{r.initialPassword}</b>（仅本次展示）
            </div>
          ),
        });
      },
    });
  };

  const unbindWechat = () => {
    modal.confirm({
      title: '客服解绑收款微信？',
      content: '仅用于导游申诉/被盗号等场景。解绑后导游需重新绑定才可提现，操作将留痕。',
      okText: '确认解绑',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          const d = await api('DELETE', `/api/admin/guides/${id}/wechat`);
          setData(d);
          message.success('已解绑（留痕）');
        } catch (e: any) {
          message.error(e.message);
        }
      },
    });
  };

  const saveEdit = async () => {
    const v = await editForm.validateFields();
    await api('PATCH', `/api/admin/guides/${id}`, {
      displayName: v.displayName,
      phone: v.phone,
      scenicAreas: (v.scenicAreas || '').split(/[,，\s]+/).filter(Boolean),
      operatorName: v.operatorName,
    });
    message.success('已保存');
    load();
  };

  const downloadQr = async () => {
    const res = await fetch(`/api/admin/guides/${id}/qrcode.png`, {
      headers: { authorization: `Bearer ${localStorage.getItem('guideHubAdminToken')}` },
    });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `guide-${g.guide_no}-qr.png`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div>
      <Space style={{ marginBottom: 12 }}>
        <Button onClick={() => nav('/guides')}>返回列表</Button>
        <Tag color={GUIDE_STATUS[g.status]?.color} style={{ fontSize: 14, padding: '2px 10px' }}>
          {GUIDE_STATUS[g.status]?.text}
        </Tag>
        {g.status === 'terminated' && !g.allow_withdrawal && <Tag color="red">提现权限已关闭</Tag>}
      </Space>

      {data.applicableRule && (
        <Alert
          style={{ marginBottom: 16 }}
          type="info"
          showIcon
          message={`当前适用规则：分成 ${(data.applicableRule.rateBps / 100).toFixed(0)}% · 等待期 ${data.applicableRule.waitingDays} 天 · 锁客期 ${
            data.applicableRule.attributeDays == null ? '永久' : `${data.applicableRule.attributeDays} 天`
          } · ${data.applicableRule.guideId ? '专属规则' : '全局默认'} · 生效 ${ts2str(data.applicableRule.effectiveFrom)}`}
        />
      )}

      <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 16 }}>
        <div>
          <Card title="导游档案" size="small">
            <Form form={editForm} layout="vertical" onFinish={saveEdit}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <Form.Item name="displayName" label="展示名">
                  <Input />
                </Form.Item>
                <Form.Item name="phone" label="联系手机号">
                  <Input />
                </Form.Item>
                <Form.Item name="scenicAreas" label="带团景区（逗号分隔）">
                  <Input />
                </Form.Item>
                <Form.Item name="operatorName" label="负责运营">
                  <Input />
                </Form.Item>
              </div>
              <Button htmlType="submit" type="primary" size="small">
                保存档案
              </Button>
            </Form>
          </Card>

          <Card title="资金池" size="small" style={{ marginTop: 16 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: 10 }}>
              {[
                ['待结算', bal.pending_settle_fen, '#fa8c16'],
                ['可提现', bal.withdrawable_fen, '#52c41a'],
                ['冻结', bal.frozen_fen, '#ff4d4f'],
                ['待抵扣', bal.pending_deduct_fen, '#722ed1'],
                ['提现占用', bal.occupied_fen, '#1677ff'],
                ['已打款', bal.paid_out_fen, '#13c2c2'],
              ].map(([label, fen, color]: any) => (
                <div key={label} style={{ padding: 10, background: '#fafafa', borderRadius: 8 }}>
                  <div style={{ color: '#999', fontSize: 12 }}>{label}</div>
                  <div style={{ fontSize: 16, fontWeight: 700, color }}>¥{fen2yuan(fen)}</div>
                </div>
              ))}
            </div>
            <Alert
              style={{ marginTop: 12 }}
              type="info"
              showIcon
              message="待结算 ≠ 可提现；冻结与待抵扣不计入可提现。所有变动见佣金流水。"
            />
          </Card>

          <Card title="合作状态变更" size="small" style={{ marginTop: 16 }}>
            <Form form={statusForm} layout="inline" onFinish={changeStatus}>
              <Form.Item name="to" initialValue="paused" style={{ width: 160 }}>
                <Input readOnly placeholder="状态" />
              </Form.Item>
              <Form.Item name="reason" style={{ flex: 1 }} rules={[{ required: true, message: '必须记录原因' }]}>
                <Input placeholder="变更原因（必填，留痕）" />
              </Form.Item>
              <Space>
                <Button onClick={() => { statusForm.setFieldValue('to', 'active'); statusForm.submit(); }}>
                  恢复合作
                </Button>
                <Button onClick={() => { statusForm.setFieldValue('to', 'paused'); statusForm.submit(); }}>
                  暂停新增推广
                </Button>
                <Button
                  danger
                  onClick={() => { statusForm.setFieldValue('to', 'terminated'); statusForm.submit(); }}
                >
                  终止合作
                </Button>
              </Space>
            </Form>
            <Table
              size="small"
              style={{ marginTop: 12 }}
              pagination={false}
              rowKey="id"
              dataSource={data.statusHistory}
              columns={[
                { title: '时间', render: (_: any, r: any) => ts2str(r.created_at) },
                { title: '变更', render: (_: any, r: any) => `${r.from_status ?? '—'} → ${r.to_status}` },
                { title: '原因', dataIndex: 'reason' },
                { title: '操作人', dataIndex: 'operator' },
              ]}
            />
          </Card>
        </div>

        <div>
          <Card title="专属码与手卡" size="small">
            {data.card ? (
              <div style={{ textAlign: 'center' }}>
                <Image width={200} src={`/api/admin/guides/${id}/qrcode.png`} preview={false} />
                <div style={{ fontSize: 20, fontWeight: 700, margin: '8px 0' }}>{g.display_name}</div>
                <div style={{ color: '#999' }}>
                  {g.guide_no} · 专属码 {data.card.code}
                </div>
                <Button type="primary" block style={{ marginTop: 12 }} onClick={downloadQr}>
                  下载专属码 PNG
                </Button>
              </div>
            ) : (
              <Alert type="warning" message="未生成专属码" />
            )}
          </Card>

          <Card title="工作台账号" size="small" style={{ marginTop: 16 }}>
            {data.account ? (
              <Descriptions column={1} size="small">
                <Descriptions.Item label="登录名">{data.account.username}</Descriptions.Item>
                <Descriptions.Item label="听着游用户编号">
                  {data.account.platformUserId || '—'}
                </Descriptions.Item>
                <Descriptions.Item label="收款微信">
                  {data.account.wxOpenid ? (
                    <>
                      {data.account.wxName}（{data.account.wxOpenid.slice(0, 6)}****{data.account.wxOpenid.slice(-4)} ·{' '}
                      {ts2str(data.account.wxBoundAt)} 绑定）
                    </>
                  ) : (
                    <span style={{ color: '#fa8c16' }}>未绑定（未绑定不可提现）</span>
                  )}
                </Descriptions.Item>
                <Descriptions.Item label="强制改密">
                  {data.account.mustChangePassword ? '是（未改初始密码）' : '否'}
                </Descriptions.Item>
                <Descriptions.Item label="最近登录">{ts2str(data.account.lastLoginAt)}</Descriptions.Item>
              </Descriptions>
            ) : (
              <Alert type="warning" message="无账号" />
            )}
            <Button block style={{ marginTop: 12 }} onClick={resetPassword}>
              重置初始密码
            </Button>
            {data.account?.wxOpenid && (
              <Button block danger style={{ marginTop: 8 }} onClick={unbindWechat}>
                客服解绑收款微信
              </Button>
            )}
          </Card>

          <Card title="合作记录" size="small" style={{ marginTop: 16 }}>
            {(data.cooperationNotes ?? []).length === 0 && <div style={{ color: '#999' }}>暂无</div>}
            {(data.cooperationNotes ?? []).map((n: any, i: number) => (
              <div key={i} style={{ marginBottom: 8 }}>
                <div style={{ color: '#999', fontSize: 12 }}>{ts2str(n.ts)} · {n.by}</div>
                <div>{n.text}</div>
              </div>
            ))}
          </Card>
        </div>
      </div>
    </div>
  );
}
