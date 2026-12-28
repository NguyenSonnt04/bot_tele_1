import { Component, lazy, Suspense, useEffect, type ReactNode } from 'react';
import { Button } from './components/ui/button';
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
import { ShopPage } from './pages/ShopPage';
import { SettingsPage } from './pages/SettingsPage';

const FinancialAlertsPage = lazy(() => import('./pages/FinancialAlertsPage'));
const DashboardPage = lazy(() => import('./pages/DashboardPage').then(m => ({ default: m.DashboardPage })));
const BotsPage = lazy(() => import('./pages/BotsPage').then(m => ({ default: m.BotsPage })));
const BotSettingsPage = lazy(() => import('./pages/BotSettingsPage').then(m => ({ default: m.BotSettingsPage })));
const BotUiPage = lazy(() => import('./pages/BotUiPage').then(m => ({ default: m.BotUiPage })));
const CommunityPage = lazy(() => import('./pages/CommunityPage').then(m => ({ default: m.CommunityPage })));
const CategoriesPage = lazy(() => import('./pages/CategoriesPage').then(m => ({ default: m.CategoriesPage })));
const ProductsPage = lazy(() => import('./pages/ProductsPage').then(m => ({ default: m.ProductsPage })));
const SuppliersPage = lazy(() => import('./pages/SuppliersPage').then(m => ({ default: m.SuppliersPage })));
const PartnerApiPage = lazy(() => import('./pages/PartnerApiPage').then(m => ({ default: m.PartnerApiPage })));
const ProductAccountsPage = lazy(() => import('./pages/ProductAccountsPage').then(m => ({ default: m.ProductAccountsPage })));
const OrdersPage = lazy(() => import('./pages/OrdersPage').then(m => ({ default: m.OrdersPage })));
const PaymentsPage = lazy(() => import('./pages/PaymentsPage').then(m => ({ default: m.PaymentsPage })));
const PaymentSettingsPage = lazy(() => import('./pages/PaymentSettingsPage').then(m => ({ default: m.PaymentSettingsPage })));
const UsersPage = lazy(() => import('./pages/UsersPage').then(m => ({ default: m.UsersPage })));
const TicketsPage = lazy(() => import('./pages/TicketsPage').then(m => ({ default: m.TicketsPage })));
const StaffPage = lazy(() => import('./pages/StaffPage').then(m => ({ default: m.StaffPage })));
const BroadcastPage = lazy(() => import('./pages/BroadcastPage').then(m => ({ default: m.BroadcastPage })));
const AuditLogsPage = lazy(() => import('./pages/AuditLogsPage').then(m => ({ default: m.AuditLogsPage })));
const AccountSubscriptionPage = lazy(() => import('./pages/AccountSubscriptionPage').then(m => ({ default: m.AccountSubscriptionPage })));
const AccountActivityPage = lazy(() => import('./pages/AccountActivityPage').then(m => ({ default: m.AccountActivityPage })));
const AccountProfilePage = lazy(() => import('./pages/AccountProfilePage').then(m => ({ default: m.AccountProfilePage })));

// AdminLayout remounts the page on navigation, so a failed chunk won't block other routes.
class PageBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) {
      return <Suspense fallback={<p role="status" className="text-sm text-muted-foreground">Đang tải trang…</p>}>
        <Routes>{this.props.children}</Routes>
      </Suspense>;
    }
    return <div className="space-y-3">
      <p role="alert" className="text-sm text-destructive">Không mở được trang này. Hãy kiểm tra kết nối và tải lại.</p>
      <Button variant="toolbarSecondary" size="toolbar" onClick={() => window.location.reload()}>Tải lại trang</Button>
    </div>;
  }
}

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
  const { search } = useLocation();
  const { data, isPending } = useQuery({
    queryKey: ['system-settings'],
    queryFn: () => apiFetch<{ defaultLandingPage?: string }>('/admin/system-settings'),
  });
  if (isPending) return <p role="status" className="text-sm text-muted-foreground">Đang mở trang quản trị…</p>;
  return <Navigate to={{ pathname: data?.defaultLandingPage || '/admin/dashboard', search }} replace />;
}

if (getAuthToken()) {
  hydrateQueryClientFromSession(queryClient);
} else {
  clearQuerySessionCache();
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
      <PageBoundary>
        <Route path="/" element={<SystemLandingRedirect />} />
        <Route path="/admin" element={<SystemLandingRedirect />} />
        <Route path="/admin/financial-alerts" element={<FinancialAlertsPage />} />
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
      </PageBoundary>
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
