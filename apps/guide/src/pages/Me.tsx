import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Dialog, Toast, Button } from 'antd-mobile';
import { RightOutline } from 'antd-mobile-icons';
import { api, setToken } from '../api';

const TIER_TEXT: Record<string, string> = { l1: '一级分佣用户', l2: '二级分佣用户' };

// 我的：账号信息 + 功能入口（分佣身份/我的手卡/合作规则）+ 退出登录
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

  const entries: [string, string, string][] = [
    ['/orders', '订单', '佣金订单 · 分账状态'],
    [
      '/distributor',
      '分佣身份',
      me?.distributorTier === 'l1'
        ? '一级 · 升级/申请进度'
        : me?.distributorTier === 'l2'
          ? '二级 · 升级进度'
          : '普通用户 · 申请成为分佣用户',
    ],
    ['/card', '我的手卡', '物料码锁客 · 邀请码发展下线'],
    ['/rules', '合作规则', '角色比例 · 锁客期 · 分账说明'],
  ];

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

      <div style={{ background: '#fff', borderRadius: 16, padding: '4px 16px', marginTop: 12 }}>
        {entries.map(([path, title, desc]) => (
          <div
            key={path}
            onClick={() => nav(path)}
            style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '14px 0', borderBottom: '1px solid #f2f3f5' }}
          >
            <div>
              <div style={{ fontWeight: 600 }}>{title}</div>
              <div style={{ fontSize: 12, color: '#999', marginTop: 2 }}>{desc}</div>
            </div>
            <RightOutline color="#ccc" />
          </div>
        ))}
      </div>

      <div style={{ marginTop: 16 }}>
        <Button block size="large" color="danger" fill="outline" onClick={logout}>
          退出登录
        </Button>
      </div>
    </div>
  );
}
