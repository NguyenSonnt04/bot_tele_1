import { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import {
  AUTH_LOGOUT_EVENT,
  apiFetch,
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
import { AdminLayout, type AdminIdentity } from './components/AdminLayout';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { BotsPage } from './pages/BotsPage';
import { BotSettingsPage } from './pages/BotSettingsPage';
import { BotUiPage } from './pages/BotUiPage';
import { CommunityPage } from './pages/CommunityPage';
import { CategoriesPage } from './pages/CategoriesPage';
import { ProductsPage } from './pages/ProductsPage';
import { SuppliersPage } from './pages/SuppliersPage';
import { PartnerApiPage } from './pages/PartnerApiPage';
import { ProductAccountsPage } from './pages/ProductAccountsPage';
import { OrdersPage } from './pages/OrdersPage';
import { PaymentsPage } from './pages/PaymentsPage';
import { PaymentSettingsPage } from './pages/PaymentSettingsPage';
import { ShopPage } from './pages/ShopPage';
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

function SystemLandingRedirect() {
  const { data } = useQuery({
    queryKey: ['system-settings'],
    queryFn: () => apiFetch<{ defaultLandingPage?: string }>('/admin/system-settings'),
  });
  return <Navigate to={data?.defaultLandingPage || '/admin/dashboard'} replace />;
}

if (getAuthToken()) {
  hydrateQueryClientFromSession(queryClient);
}
attachQuerySessionPersistence(queryClient);

function ProtectedRoutes() {
  const { search } = useLocation();
  const hadRawToken = hasRawStoredToken();
  const token = getAuthToken();
  const { data: admin } = useQuery({
    queryKey: ['auth-me'],
    queryFn: () => apiFetch<AdminIdentity>('/auth/me'),
    enabled: Boolean(token),
    refetchOnWindowFocus: true,
    refetchInterval: 60_000,
    retry: false,
  });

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
      if ((e.key === 'bot_admin_token' || e.key === null) && e.newValue !== token) {
        clearQuerySessionCache();
        queryClient.clear();
        window.location.reload();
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
    <AdminLayout admin={admin}>
      <Routes>
        <Route path="/" element={<SystemLandingRedirect />} />
        <Route path="/admin" element={<SystemLandingRedirect />} />
        <Route path="/admin/dashboard" element={<DashboardPage showStaff={admin?.internalMode === false} />} />
        <Route path="/admin/bots" element={<BotsPage />} />
        <Route path="/admin/bot-settings" element={<BotSettingsPage />} />
        <Route path="/admin/bot-ui" element={<BotUiPage />} />
        <Route path="/admin/channel" element={<CommunityPage section="channel" />} />
        <Route path="/admin/referrals" element={<CommunityPage section="referrals" />} />
        <Route path="/admin/categories" element={<CategoriesPage />} />
        <Route path="/admin/products" element={<ProductsPage />} />
        <Route path="/admin/suppliers" element={<SuppliersPage />} />
        <Route path="/admin/partner-api" element={<PartnerApiPage />} />
        <Route
          path="/admin/products/:productId/accounts"
          element={<ProductAccountsPage />}
        />
        <Route path="/admin/orders" element={<OrdersPage />} />
        <Route path="/admin/bank_accounts" element={<Navigate to={{ pathname: '/admin/payments/domestic', search }} replace />} />
        <Route path="/admin/payments" element={<PaymentsPage />} />
        <Route path="/admin/payments/settings" element={<PaymentSettingsPage section="general" />} />
        <Route path="/admin/payments/qr" element={<PaymentSettingsPage section="qr" />} />
        <Route path="/admin/payments/domestic" element={<PaymentsPage />} />
        <Route path="/admin/payments/international" element={<PaymentSettingsPage section="international" />} />
        <Route path="/admin/users" element={<UsersPage />} />
        <Route path="/admin/tickets" element={<TicketsPage />} />
        <Route path="/admin/broadcast" element={<BroadcastPage />} />
        <Route
          path="/admin/staff"
          element={admin?.internalMode
            ? <Navigate to={{ pathname: '/admin/audit', search }} replace />
            : admin?.internalMode === false ? <StaffPage /> : null}
        />
        <Route path="/admin/settings" element={<SettingsPage />} />
        <Route path="/admin/audit" element={<AuditLogsPage />} />
        <Route
          path="/admin/account/subscription"
          element={admin?.internalMode
            ? <Navigate to={{ pathname: '/admin/account/profile', search }} replace />
            : admin?.internalMode === false ? <AccountSubscriptionPage /> : null}
        />
        <Route
          path="/admin/account/activity"
          element={<AccountActivityPage />}
        />
        <Route
          path="/admin/account/profile"
          element={<AccountProfilePage showSubscription={admin?.internalMode === false} />}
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
          <Route path="/shop/:botId" element={<ShopPage />} />
          <Route path="/*" element={<ProtectedRoutes />} />
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  );
}

export default App;
