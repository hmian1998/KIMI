import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { canAccessModule, type ModulePath } from '../utils/module-access';

export function ProtectedRoute({
  children,
  modulePath
}: {
  children: React.ReactNode;
  modulePath?: ModulePath;
}) {
  const { token, user, shops, selectedShopId, isRestoringSession } = useAuth();
  const location = useLocation();

  const selectedShop = shops.find((shop) => shop.id === selectedShopId) ?? null;

  if (!token) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  if (!user && isRestoringSession) {
    return <div style={{ padding: 24 }}>Restoring your session...</div>;
  }

  if (!user) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  if (modulePath && !canAccessModule(modulePath, user, selectedShop)) {
    return <Navigate to="/dashboard" replace />;
  }

  return <>{children}</>;
}
