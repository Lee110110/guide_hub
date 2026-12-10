import { useState } from 'react';
import { Input, Button, Toast, Dialog } from 'antd-mobile';
import { useNavigate } from 'react-router-dom';
import { api, setToken } from '../api';

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ marginBottom: 16 }}>
      <div style={{ color: '#666', fontSize: 13, marginBottom: 6 }}>{label}</div>
      {children}
    </div>
  );
}

export default function LoginPage() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const nav = useNavigate();

  // 改密视图（首次登录强制）
  const [changing, setChanging] = useState(false);
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newPassword2, setNewPassword2] = useState('');

  const login = async () => {
    if (!username || !password) {
      Toast.show('请输入账号和密码');
      return;
    }
    setLoading(true);
    try {
      const r = await api('POST', '/api/guide/auth/login', { username, password });
      setToken(r.token);
      if (r.mustChangePassword) {
        setChanging(true);
        setOldPassword(password);
        Toast.show('首次登录，请先修改初始密码');
      } else {
        nav('/', { replace: true });
      }
    } catch (e: any) {
      Toast.show(e.message);
    } finally {
      setLoading(false);
    }
  };

  const changePassword = async () => {
    if (!newPassword || newPassword.length < 6) {
      Toast.show('新密码至少 6 位');
      return;
    }
    if (newPassword !== newPassword2) {
      Toast.show('两次输入不一致');
      return;
    }
    try {
      await api('POST', '/api/guide/auth/change-password', { oldPassword, newPassword });
      Dialog.alert({
        title: '修改成功',
        content: '请牢记新密码，下次登录使用。',
        onConfirm: () => nav('/', { replace: true }),
      });
    } catch (e: any) {
      Toast.show(e.message);
    }
  };

  return (
    <div style={{ maxWidth: 480, margin: '0 auto', minHeight: '100vh', background: '#f6f7fb', padding: 24 }}>
      <div style={{ marginTop: 48, textAlign: 'center' }}>
        <div style={{ fontSize: 24, fontWeight: 700 }}>听着游 · 导游工作台</div>
        <div style={{ color: '#999', marginTop: 8, fontSize: 13 }}>合作导游专用 · 仅本人数据</div>
      </div>
      <div style={{ marginTop: 48, background: '#fff', borderRadius: 16, padding: 24 }}>
        {!changing ? (
          <>
            <Field label="登录名（运营提供的账号）">
              <Input value={username} onChange={setUsername} placeholder="手机号" clearable />
            </Field>
            <Field label="密码">
              <Input value={password} onChange={setPassword} type="password" clearable />
            </Field>
            <Button color="primary" block loading={loading} onClick={login} size="large">
              登录
            </Button>
          </>
        ) : (
          <>
            <div style={{ fontWeight: 600, marginBottom: 16 }}>首次登录，请修改初始密码</div>
            <Field label="原密码">
              <Input value={oldPassword} onChange={setOldPassword} type="password" />
            </Field>
            <Field label="新密码（至少 6 位）">
              <Input value={newPassword} onChange={setNewPassword} type="password" />
            </Field>
            <Field label="重复新密码">
              <Input value={newPassword2} onChange={setNewPassword2} type="password" />
            </Field>
            <Button color="primary" block onClick={changePassword} size="large">
              确认修改
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
