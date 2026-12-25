import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Dialog, Toast, Button } from 'antd-mobile';
import { api, setToken } from '../api';

const TIER_TEXT: Record<string, string> = { l1: '一级分佣用户', l2: '二级分佣用户' };

// 我的：账号信息 + 退出登录
export default function MePage() {
  const nav = useNavigate();
  const [me, setMe] = useState<any>(null);

  useEffect(() => {
    api('GET', '/api/guide/me').then(setMe).catch((e) => Toast.show(e.message));
  }, []);

  const logout = () => {
    Dialog.confirm({
      title: '退出登录？',
      content: '退出后需重新输入账号密码登录',
      confirmText: '退出',
      cancelText: '取消',
      onConfirm: () => {
        setToken(null);
        nav('/login', { replace: true });
      },
    });
  };

  return (
    <div style={{ padding: 16 }}>
      <div style={{ background: '#fff', borderRadius: 16, padding: 20, display: 'flex', alignItems: 'center', gap: 12 }}>
        <div
          style={{
            width: 48,
            height: 48,
            borderRadius: 24,
            background: '#fff6ed',
            color: '#ff7a2f',
            fontWeight: 800,
            fontSize: 20,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
          }}
        >
          {(me?.displayName || '我').slice(0, 1)}
        </div>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: 16 }}>{me?.displayName || '—'}</div>
          <div style={{ fontSize: 12, color: '#999', marginTop: 2 }}>
            {me?.userId || ''}
            {me?.distributorTier ? ` · ${TIER_TEXT[me.distributorTier] ?? me.distributorTier}` : ' · 普通用户'}
          </div>
        </div>
      </div>

      <div style={{ marginTop: 16 }}>
        <Button block size="large" color="danger" fill="outline" onClick={logout}>
          退出登录
        </Button>
      </div>
    </div>
  );
}
