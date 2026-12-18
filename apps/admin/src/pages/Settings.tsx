import { useEffect, useState } from 'react';
import { Card, InputNumber, Button, Tag, App as AntApp, Space, Alert } from 'antd';
import { api } from '../api';

// 系统配置：全局业务政策（独立于分佣规则版本）
export default function SettingsPage() {
  const [lockInDays, setLockInDays] = useState<number | null>(90);
  const [input, setInput] = useState<string>('90');
  const [saving, setSaving] = useState(false);
  const { message } = AntApp.useApp();

  const load = async () => {
    const s = await api('GET', '/api/admin/settings');
    setLockInDays(s.lockInDays);
    setInput(s.lockInDays == null ? 'permanent' : String(s.lockInDays));
  };
  useEffect(() => {
    load();
  }, []);

  const save = async () => {
    setSaving(true);
    try {
      const v = input.trim();
      await api('PUT', '/api/admin/settings/lock-in-days', { value: v === 'permanent' ? 'permanent' : v });
      message.success('已保存');
      load();
    } catch (e: any) {
      message.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="系统配置存放全局业务政策——独立于分佣规则版本，修改后立即生效，不区分商品类型。"
      />

      <Card
        title="全局锁客期"
        size="small"
        extra={<Tag color={lockInDays == null ? 'green' : 'blue'}>{lockInDays == null ? '永久' : `${lockInDays} 天`}</Tag>}
      >
        <Space>
          <InputNumber
            min={1}
            max={3650}
            value={lockInDays ?? undefined}
            placeholder="永久"
            style={{ width: 120 }}
            onChange={(v) => setInput(v == null ? 'permanent' : String(v))}
          />
          <Button onClick={() => setInput('permanent')}>永久</Button>
          <Button type="primary" loading={saving} onClick={save}>
            保存
          </Button>
        </Space>
        <div style={{ color: '#999', fontSize: 12, marginTop: 8, lineHeight: 1.6 }}>
          游客绑定后 N 天内（含）的订单参与分佣（首购+复购），期满后该游客新订单不再计佣。
          <br />
          <strong>修改后立即对全局生效</strong>——不区分商品类型、不随分佣规则版本变更。
          <br />
          示例：设为 90 天 → 绑定第 90 天当天的订单仍计佣，第 91 天起不计佣。
        </div>
      </Card>
    </div>
  );
}
