import { useEffect, useState } from 'react';
import { Card, InputNumber, Button, Tag, App as AntApp, Space, Alert } from 'antd';
import { api } from '../api';

// 系统配置：全局业务政策（独立于角色费率）
export default function SettingsPage() {
  const [lockInDays, setLockInDays] = useState<number | null>(90);
  const [threshold, setThreshold] = useState<number>(500);
  const [lockInput, setLockInput] = useState<string>('90');
  const [thresholdInput, setThresholdInput] = useState<string>('500');
  const [savingLock, setSavingLock] = useState(false);
  const [savingThreshold, setSavingThreshold] = useState(false);
  const { message } = AntApp.useApp();

  const load = async () => {
    const s = await api('GET', '/api/admin/settings');
    setLockInDays(s.lockInDays ?? null);
    setLockInput(s.lockInDays == null ? 'permanent' : String(s.lockInDays));
    setThreshold(s.upgradeOrderThreshold ?? 500);
    setThresholdInput(String(s.upgradeOrderThreshold ?? 500));
  };
  useEffect(() => {
    load();
  }, []);

  const saveLock = async () => {
    setSavingLock(true);
    try {
      const v = lockInput.trim();
      await api('PUT', '/api/admin/settings/lock_in_days', { value: v === 'permanent' ? 'permanent' : v });
      message.success('已保存');
      load();
    } catch (e: any) {
      message.error(e.message);
    } finally {
      setSavingLock(false);
    }
  };

  const saveThreshold = async () => {
    setSavingThreshold(true);
    try {
      await api('PUT', '/api/admin/settings/upgrade_order_threshold', { value: thresholdInput });
      message.success('已保存');
      load();
    } catch (e: any) {
      message.error(e.message);
    } finally {
      setSavingThreshold(false);
    }
  };

  return (
    <div>
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="系统配置存放全局业务政策——独立于角色费率，修改后立即生效，不区分商品类型。"
      />

      <Card
        title="全局锁客期"
        size="small"
        style={{ marginBottom: 16 }}
        extra={<Tag color={lockInDays == null ? 'green' : 'blue'}>{lockInDays == null ? '永久' : `${lockInDays} 天`}</Tag>}
      >
        <Space>
          <InputNumber
            min={1}
            max={3650}
            value={lockInDays ?? undefined}
            placeholder="永久"
            style={{ width: 120 }}
            onChange={(v) => setLockInput(v == null ? 'permanent' : String(v))}
          />
          <Button onClick={() => setLockInput('permanent')}>永久</Button>
          <Button type="primary" loading={savingLock} onClick={saveLock}>
            保存
          </Button>
        </Space>
        <div style={{ color: '#999', fontSize: 12, marginTop: 8, lineHeight: 1.6 }}>
          游客扫物料码绑定后 N 天内（含）的订单参与分佣（首购+复购），期满后绑定自动失效，该游客新订单不再计佣。
          <br />
          <strong>修改后立即对全局生效</strong>——只影响之后新创建的绑定，已有绑定的到期时间按创建时锁客期计算。
          <br />
          示例：设为 90 天 → 绑定第 90 天当天的订单仍计佣，第 91 天起不计佣。
        </div>
      </Card>

      <Card
        title="二级升级一级阈值（订单数）"
        size="small"
        extra={<Tag color="blue">{threshold} 单</Tag>}
      >
        <Space>
          <InputNumber
            min={1}
            max={100000}
            value={threshold}
            style={{ width: 120 }}
            onChange={(v) => setThresholdInput(v == null ? '500' : String(v))}
          />
          <Button type="primary" loading={savingThreshold} onClick={saveThreshold}>
            保存
          </Button>
        </Space>
        <div style={{ color: '#999', fontSize: 12, marginTop: 8, lineHeight: 1.6 }}>
          二级分佣用户累计计佣订单数达到该阈值后，可发起升级为一级分佣用户的申请，经管理员审批通过后生效。
          <br />
          示例：设为 500 → 二级用户累计 500 单后在工作台看到「升级申请」入口。
        </div>
      </Card>
    </div>
  );
}
