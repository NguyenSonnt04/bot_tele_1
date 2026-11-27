import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { getAuthToken } from './lib/api';
import { AdminLayout } from './components/AdminLayout';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { ModulePlaceholderPage } from './pages/ModulePlaceholderPage';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, refetchOnWindowFocus: false },
  },
});

function ProtectedRoutes() {
  if (!getAuthToken()) {
    return <Navigate to="/login" replace />;
  }
  return (
    <AdminLayout>
      <Routes>
        <Route path="/admin/dashboard" element={<DashboardPage />} />
        <Route
          path="/admin/bots"
          element={
            <ModulePlaceholderPage
              title="Quản lý Bots & Giao diện Bot"
              description="Quản lý token bot mã hóa AES-256-GCM, lời chào /start và mẫu tin trả hàng."
            />
          }
        />
        <Route
          path="/admin/categories"
          element={
            <ModulePlaceholderPage
              title="Quản lý Danh mục"
              description="Quản lý danh mục cha/con, icon, ảnh, thứ tự hiển thị và bật/tắt tức thì."
            />
          }
        />
        <Route
          path="/admin/products"
          element={
            <ModulePlaceholderPage
              title="Quản lý Sản phẩm"
              description="Quản lý SKU, giá VND, kho 1-1 / vô hạn, ghim nổi bật ★ và nút báo hàng về."
            />
          }
        />
        <Route
          path="/admin/orders"
          element={
            <ModulePlaceholderPage
              title="Quản lý Đơn hàng"
              description="Danh sách đơn hàng, giữ kho 10 phút và xác nhận thủ công/dev để nhả tài khoản."
            />
          }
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
