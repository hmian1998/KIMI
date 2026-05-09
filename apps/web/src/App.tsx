import { ConfigProvider } from 'antd';
import { Suspense, lazy } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { AppCrashBoundary } from './components/AppCrashBoundary';
import { ProtectedRoute } from './components/ProtectedRoute';
import { AuthProvider } from './context/AuthContext';

const AppShell = lazy(async () => ({ default: (await import('./components/AppShell')).AppShell }));
const CommunicationsPage = lazy(async () => ({ default: (await import('./pages/CommunicationsPage')).CommunicationsPage }));
const ComplaintsPage = lazy(async () => ({ default: (await import('./pages/ComplaintsPage')).ComplaintsPage }));
const CustomerBoardPage = lazy(async () => ({ default: (await import('./pages/CustomerBoardPage')).CustomerBoardPage }));
const CustomersPage = lazy(async () => ({ default: (await import('./pages/CustomersPage')).CustomersPage }));
const DashboardPage = lazy(async () => ({ default: (await import('./pages/DashboardPage')).DashboardPage }));
const FinancePage = lazy(async () => ({ default: (await import('./pages/FinancePage')).FinancePage }));
const HRPage = lazy(async () => ({ default: (await import('./pages/HRPage')).HRPage }));
const InventoryPage = lazy(async () => ({ default: (await import('./pages/InventoryPage')).InventoryPage }));
const LoginPage = lazy(async () => ({ default: (await import('./pages/LoginPage')).LoginPage }));
const OnlinePage = lazy(async () => ({ default: (await import('./pages/OnlinePage')).OnlinePage }));
const PurchasesPage = lazy(async () => ({ default: (await import('./pages/PurchasesPage')).PurchasesPage }));
const ReportsPage = lazy(async () => ({ default: (await import('./pages/ReportsPage')).ReportsPage }));
const SalesPage = lazy(async () => ({ default: (await import('./pages/SalesPage')).SalesPage }));
const ServicesPage = lazy(async () => ({ default: (await import('./pages/ServicesPage')).ServicesPage }));
const SettingsPage = lazy(async () => ({ default: (await import('./pages/SettingsPage')).SettingsPage }));
const ShopsPage = lazy(async () => ({ default: (await import('./pages/ShopsPage')).ShopsPage }));
const ShowroomPage = lazy(async () => ({ default: (await import('./pages/ShowroomPage')).ShowroomPage }));
const StoreDisabledPage = lazy(async () => ({ default: (await import('./pages/StoreDisabledPage')).StoreDisabledPage }));
const TransfersPage = lazy(async () => ({ default: (await import('./pages/TransfersPage')).TransfersPage }));
const UsersPage = lazy(async () => ({ default: (await import('./pages/UsersPage')).UsersPage }));
const WarrantyPage = lazy(async () => ({ default: (await import('./pages/WarrantyPage')).WarrantyPage }));

function RouteLoadingFallback() {
  return <div style={{ padding: 24 }}>Loading...</div>;
}

export default function App() {
  return (
    <ConfigProvider
      theme={{
        token: {
          colorPrimary: '#0f7b6c',
          borderRadius: 10
        }
      }}
    >
      <AppCrashBoundary>
        <AuthProvider>
          <Suspense fallback={<RouteLoadingFallback />}>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route path="/store" element={<StoreDisabledPage />} />
              <Route path="/complaints" element={<ComplaintsPage />} />
              <Route path="/showroom-legacy/*" element={<Navigate to="/showroom?screen=pos" replace />} />
              <Route
                path="/customer-board"
                element={
                  <ProtectedRoute>
                    <CustomerBoardPage />
                  </ProtectedRoute>
                }
              />

              <Route
                path="/"
                element={
                  <ProtectedRoute>
                    <AppShell />
                  </ProtectedRoute>
                }
              >
                <Route index element={<Navigate to="/dashboard" replace />} />
                <Route
                  path="dashboard"
                  element={
                    <ProtectedRoute modulePath="/dashboard">
                      <DashboardPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="shops-admin"
                  element={
                    <ProtectedRoute modulePath="/shops-admin">
                      <ShopsPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="customers"
                  element={
                    <ProtectedRoute modulePath="/customers">
                      <CustomersPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="inventory"
                  element={
                    <ProtectedRoute modulePath="/inventory">
                      <InventoryPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="transfers"
                  element={
                    <ProtectedRoute modulePath="/transfers">
                      <TransfersPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="sales"
                  element={
                    <ProtectedRoute modulePath="/sales">
                      <SalesPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="purchases"
                  element={
                    <ProtectedRoute modulePath="/purchases">
                      <PurchasesPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="services"
                  element={
                    <ProtectedRoute modulePath="/services">
                      <ServicesPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="showroom"
                  element={
                    <ProtectedRoute modulePath="/showroom">
                      <ShowroomPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="warranty"
                  element={
                    <ProtectedRoute modulePath="/warranty">
                      <WarrantyPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="finance"
                  element={
                    <ProtectedRoute modulePath="/finance">
                      <FinancePage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="hr"
                  element={
                    <ProtectedRoute modulePath="/hr">
                      <HRPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="communications"
                  element={
                    <ProtectedRoute modulePath="/communications">
                      <CommunicationsPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="online"
                  element={
                    <ProtectedRoute modulePath="/online">
                      <OnlinePage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="reports"
                  element={
                    <ProtectedRoute modulePath="/reports">
                      <ReportsPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="users"
                  element={
                    <ProtectedRoute modulePath="/users">
                      <UsersPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="settings"
                  element={
                    <ProtectedRoute modulePath="/settings">
                      <SettingsPage />
                    </ProtectedRoute>
                  }
                />
              </Route>

              <Route path="*" element={<Navigate to="/dashboard" replace />} />
            </Routes>
          </Suspense>
        </AuthProvider>
      </AppCrashBoundary>
    </ConfigProvider>
  );
}
