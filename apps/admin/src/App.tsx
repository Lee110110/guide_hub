import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import AppLayout from './pages/AppLayout';
import LoginPage from './pages/Login';
import OverviewPage from './pages/Overview';
import GuidesPage from './pages/Guides';
import GuideDetailPage from './pages/GuideDetail';
import UsersPage from './pages/Users';
import UserDetailPage from './pages/UserDetail';
import AttributionPage from './pages/Attribution';
import RulesPage from './pages/Rules';
import OrdersPage from './pages/Orders';
import AfterSalesPage from './pages/AfterSales';
import CommissionsPage from './pages/Commissions';
import StatsGuidesPage from './pages/StatsGuides';
import FeedbacksPage from './pages/Feedbacks';
import AuditLogsPage from './pages/AuditLogs';
import SettingsPage from './pages/Settings';
import RolesPage from './pages/Roles';
import ApplicationsPage from './pages/Applications';
import { getToken } from './api';

function RequireAuth({ children }: { children: React.ReactNode }) {
  const loc = useLocation();
  if (!getToken()) return <Navigate to="/login" replace state={{ from: loc }} />;
  return <>{children}</>;
}

export default function App() {
  return (
    <ConfigProvider locale={zhCN}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/" element={<RequireAuth><AppLayout /></RequireAuth>}>
          <Route index element={<OverviewPage />} />
          <Route path="guides" element={<GuidesPage />} />
          <Route path="guides/:id" element={<GuideDetailPage />} />
          <Route path="users" element={<UsersPage />} />
          <Route path="users/:userId" element={<UserDetailPage />} />
          <Route path="attribution" element={<AttributionPage />} />
          <Route path="rules" element={<RulesPage />} />
          <Route path="roles" element={<RolesPage />} />
          <Route path="applications" element={<ApplicationsPage />} />
          <Route path="orders" element={<OrdersPage />} />
          <Route path="after-sales" element={<AfterSalesPage />} />
          <Route path="commissions" element={<CommissionsPage />} />
          <Route path="stats-guides" element={<StatsGuidesPage />} />
          <Route path="feedbacks" element={<FeedbacksPage />} />
          <Route path="audit-logs" element={<AuditLogsPage />} />
          <Route path="settings" element={<SettingsPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </ConfigProvider>
  );
}
