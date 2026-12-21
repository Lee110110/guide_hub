import { useState } from 'react';
import { Layout, Menu, Button, Modal, App as AntApp } from 'antd';
import {
  DashboardOutlined,
  TeamOutlined,
  IdcardOutlined,
  LinkOutlined,
  PercentageOutlined,
  ProfileOutlined,
  CustomerServiceOutlined,
  PayCircleOutlined,
  AuditOutlined,
  BarChartOutlined,
  CommentOutlined,
  FileSearchOutlined,
  SettingOutlined,
  LogoutOutlined,
} from '@ant-design/icons';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { api, setToken } from '../api';

const { Sider, Header, Content } = Layout;

export default function AppLayout() {
  const [collapsed, setCollapsed] = useState(false);
  const nav = useNavigate();
  const loc = useLocation();
  const { message } = AntApp.useApp();

  const menus = [
    { key: '/', icon: <DashboardOutlined />, label: '概览' },
    { key: '/users', icon: <TeamOutlined />, label: '用户分佣' },
    { key: '/guides', icon: <TeamOutlined />, label: '导游物料管理' },
    { key: '/attribution', icon: <LinkOutlined />, label: '归属查询' },
    { key: '/roles', icon: <IdcardOutlined />, label: '角色管理' },
    { key: '/rules', icon: <PercentageOutlined />, label: '规则管理' },
    { key: '/applications', icon: <AuditOutlined />, label: '申请审批' },
    { key: '/orders', icon: <ProfileOutlined />, label: '订单与售后' },
    { key: '/after-sales', icon: <CustomerServiceOutlined />, label: '售后登记' },
    { key: '/commissions', icon: <PayCircleOutlined />, label: '佣金流水' },
    { key: '/stats-guides', icon: <BarChartOutlined />, label: '数据与导出' },
    { key: '/feedbacks', icon: <CommentOutlined />, label: '问题反馈' },
    { key: '/audit-logs', icon: <FileSearchOutlined />, label: '操作留痕' },
    { key: '/settings', icon: <SettingOutlined />, label: '系统配置' },
  ];

  const logout = () => {
    Modal.confirm({
      title: '退出登录？',
      onOk: () => {
        setToken(null);
        nav('/login');
      },
    });
  };

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Sider
        collapsible
        collapsed={collapsed}
        onCollapse={setCollapsed}
        theme="light"
        style={{ borderRight: '1px solid #f0f0f0' }}
      >
        <div style={{ height: 48, margin: 12, fontWeight: 700, fontSize: 15, textAlign: 'center' }}>
          {collapsed ? '导' : '导游合作管理'}
        </div>
        <Menu
          mode="inline"
          selectedKeys={[loc.pathname === '/guides' && loc.state ? '/guides' : loc.pathname]}
          items={menus}
          onClick={(e) => nav(e.key)}
        />
      </Sider>
      <Layout>
        <Header
          style={{
            background: '#fff',
            padding: '0 24px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            borderBottom: '1px solid #f0f0f0',
            height: 56,
          }}
        >
          <span style={{ color: '#999', fontSize: 13 }}>听着游 · 导游定向合作 · 运营管理后台</span>
          <Button
            type="text"
            icon={<LogoutOutlined />}
            onClick={logout}
            onMouseEnter={() => message.destroy()}
          >
            退出
          </Button>
        </Header>
        <Content style={{ margin: 16 }}>
          <Outlet />
        </Content>
      </Layout>
    </Layout>
  );
}
