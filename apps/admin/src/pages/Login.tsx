import { useState } from 'react';
import { Card, Form, Input, Button, App as AntApp } from 'antd';
import { useNavigate } from 'react-router-dom';
import { api, setToken } from '../api';

export default function LoginPage() {
  const [loading, setLoading] = useState(false);
  const nav = useNavigate();
  const { message } = AntApp.useApp();

  const onFinish = async (v: { username: string; password: string }) => {
    setLoading(true);
    try {
      const r = await api('POST', '/api/admin/auth/login', v);
      setToken(r.token);
      nav('/');
    } catch (e: any) {
      message.error(e.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: '#f5f6f8',
      }}
    >
      <Card title="听着游 · 导游合作管理后台" style={{ width: 380 }}>
        <Form layout="vertical" onFinish={onFinish}>
          <Form.Item name="username" label="账号" rules={[{ required: true, message: '请输入账号' }]}>
            <Input placeholder="admin" />
          </Form.Item>
          <Form.Item name="password" label="密码" rules={[{ required: true, message: '请输入密码' }]}>
            <Input.Password />
          </Form.Item>
          <Button type="primary" htmlType="submit" block loading={loading}>
            登录
          </Button>
        </Form>
        <div style={{ color: '#999', fontSize: 12, marginTop: 12 }}>
          演示账号：admin/admin123 · finance/finance123 · operator/operator123
        </div>
      </Card>
    </div>
  );
}
