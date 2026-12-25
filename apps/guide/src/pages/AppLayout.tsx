import { useState } from 'react';
import { Outlet, useNavigate, useLocation } from 'react-router-dom';
import { TabBar, NavBar, Dialog } from 'antd-mobile';
import {
  AppOutline,
  SystemQRcodeOutline,
  PayCircleOutline,
  UserOutline,
} from 'antd-mobile-icons';
import { setToken } from '../api';

export default function AppLayout() {
  const nav = useNavigate();
  const loc = useLocation();

  const tabs = [
    { key: '/', title: '钱包', icon: <AppOutline /> },
    { key: '/card', title: '手卡', icon: <SystemQRcodeOutline /> },
    { key: '/orders', title: '订单', icon: <PayCircleOutline /> },
    { key: '/me', title: '我的', icon: <UserOutline /> },
  ];

  const activeKey = tabs.some((t) => t.key === loc.pathname) ? loc.pathname : '/';

  const hideTabBar = ['/withdrawals', '/rules', '/distributor'].includes(loc.pathname);

  return (
    <div style={{ maxWidth: 480, margin: '0 auto', minHeight: '100vh', background: '#f6f7fb', position: 'relative' }}>
      <div style={{ paddingBottom: hideTabBar ? 16 : 60 }}>
        {loc.pathname !== '/' && (
          <NavBar
            onBack={() => nav('/')}
            right={
              <span
                onClick={() =>
                  Dialog.confirm({
                    title: '退出登录？',
                    onConfirm: () => {
                      setToken(null);
                      nav('/login', { replace: true });
                    },
                  })
                }
              >
                退出
              </span>
            }
          >
            {tabs.find((t) => t.key === loc.pathname)?.title ??
              ({ '/rules': '合作规则', '/distributor': '分佣身份' } as any)[loc.pathname] ??
              ''}
          </NavBar>
        )}
        <Outlet />
      </div>
      {!hideTabBar && (
        <div style={{ position: 'fixed', bottom: 0, width: '100%', maxWidth: 480, background: '#fff', borderTop: '1px solid #eee' }}>
          <TabBar
            activeKey={activeKey}
            onChange={(k) => {
              nav(k);
            }}
          >
            {tabs.map((t) => (
              <TabBar.Item key={t.key} icon={t.icon} title={t.title} />
            ))}
          </TabBar>
        </div>
      )}
    </div>
  );
}
