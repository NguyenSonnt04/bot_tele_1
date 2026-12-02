import { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  AUTH_LOGOUT_EVENT,
  forceLogout,
  getAuthToken,
  hasRawStoredToken,
  isTokenExpired,
  parseJwtExpMs,
} from './lib/api';
import {
  attachQuerySessionPersistence,
  clearQuerySessionCache,
  hydrateQueryClientFromSession,
} from './lib/queryCache';
import { AdminLayout } from './components/AdminLayout';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { BotsPage } from './pages/BotsPage';
import { BotUiPage } from './pages/BotUiPage';
import { CategoriesPage } from './pages/CategoriesPage';
import { ProductsPage } from './pages/ProductsPage';
import { ProductAccountsPage } from './pages/ProductAccountsPage';
import { OrdersPage } from './pages/OrdersPage';
import { UsersPage } from './pages/UsersPage';
import { TicketsPage } from './pages/TicketsPage';
import { StaffPage } from './pages/StaffPage';
import { SettingsPage } from './pages/SettingsPage';
import { BroadcastPage } from './pages/BroadcastPage';
import { AuditLogsPage } from './pages/AuditLogsPage';
import { AccountSubscriptionPage } from './pages/AccountSubscriptionPage';
import { AccountActivityPage } from './pages/AccountActivityPage';
import { AccountProfilePage } from './pages/AccountProfilePage';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
      staleTime: 15_000,
    },
  },
});

if (getAuthToken()) {
  hydrateQueryClientFromSession(queryClient);
}
attachQuerySessionPersistence(queryClient);

function ProtectedRoutes() {
  const hadRawToken = hasRawStoredToken();
  const token = getAuthToken();

  useEffect(() => {
    const onLogout = () => {
      clearQuerySessionCache();
      queryClient.clear();
    };
    window.addEventListener(AUTH_LOGOUT_EVENT, onLogout);
    return () => window.removeEventListener(AUTH_LOGOUT_EVENT, onLogout);
  }, []);

  useEffect(() => {
    if (!token) return;

    const checkSession = () => {
      const current = localStorage.getItem('bot_admin_token');
      if (!current || isTokenExpired(current)) {
        forceLogout('expired');
      }
    };

    const expMs = parseJwtExpMs(token);
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (expMs) {
      const remaining = expMs - Date.now() - 2000;
      if (remaining <= 0) {
        forceLogout('expired');
        return;
      }
      // Cap setTimeout below 2^31-1 (~24.8 days) and re-check cleanly
      timer = setTimeout(checkSession, Math.min(remaining, 2_000_000_000));
    }

    const onVisibility = () => {
      if (document.visibilityState === 'visible') checkSession();
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'bot_admin_token' && !e.newValue) {
        forceLogout('manual');
      }
    };

    window.addEventListener('focus', checkSession);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('storage', onStorage);

    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener('focus', checkSession);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('storage', onStorage);
    };
  }, [token]);

  if (!token) {
    queryClient.clear();
    return (
      <Navigate to={hadRawToken ? '/login?expired=1' : '/login'} replace />
    );
  }
  return (
    <AdminLayout>
      <Routes>
        <Route path="/admin/dashboard" element={<DashboardPage />} />
        <Route path="/admin/bots" element={<BotsPage />} />
        <Route path="/admin/bot-ui" element={<BotUiPage />} />
        <Route path="/admin/categories" element={<CategoriesPage />} />
        <Route path="/admin/products" element={<ProductsPage />} />
        <Route
          path="/admin/products/:productId/accounts"
          element={<ProductAccountsPage />}
        />
        <Route path="/admin/orders" element={<OrdersPage />} />
        <Route path="/admin/users" element={<UsersPage />} />
        <Route path="/admin/tickets" element={<TicketsPage />} />
        <Route path="/admin/broadcast" element={<BroadcastPage />} />
        <Route path="/admin/staff" element={<StaffPage />} />
        <Route path="/admin/settings" element={<SettingsPage />} />
        <Route path="/admin/audit" element={<AuditLogsPage />} />
        <Route
          path="/admin/account/subscription"
          element={<AccountSubscriptionPage />}
        />
        <Route
          path="/admin/account/activity"
          element={<AccountActivityPage />}
        />
        <Route
          path="/admin/account/profile"
          element={<AccountProfilePage />}
        />
        <Route
          path="/admin/account"
          element={<Navigate to="/admin/account/profile" replace />}
        />
        <Route path="*" element={<Navigate to="/admin/dashboard" replace />} />
      </Routes>
    </AdminLayout>
  );
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/*" element={<ProtectedRoutes />} />
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  );
}

export default App;
