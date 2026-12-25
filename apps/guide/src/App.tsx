import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import AppLayout from './pages/AppLayout';
import LoginPage from './pages/Login';
import HomePage from './pages/Home';
import CardPage from './pages/Card';
import StatsPage from './pages/Stats';
import OrdersPage from './pages/Orders';
import RulesPage from './pages/Rules';
import FeedbackPage from './pages/Feedback';
import DistributorPage from './pages/Distributor';
import ApplyCardPage from './pages/ApplyCard';
import MePage from './pages/Me';
import { getToken } from './api';

function RequireAuth({ children }: { children: React.ReactNode }) {
  const loc = useLocation();
  if (!getToken()) return <Navigate to="/login" replace state={{ from: loc.pathname }} />;
  return <>{children}</>;
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/apply" element={<ApplyCardPage />} />
      <Route
        path="/"
        element={
          <RequireAuth>
            <AppLayout />
          </RequireAuth>
        }
      >
        <Route index element={<HomePage />} />
        <Route path="card" element={<CardPage />} />
        <Route path="distributor" element={<DistributorPage />} />
        <Route path="stats" element={<StatsPage />} />
        <Route path="orders" element={<OrdersPage />} />
        <Route path="rules" element={<RulesPage />} />
        <Route path="feedback" element={<FeedbackPage />} />
        <Route path="me" element={<MePage />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
