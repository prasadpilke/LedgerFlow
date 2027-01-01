import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { LedgerFlowLogo } from '../components/ui/Logo';
import { useAuth } from '../providers/AuthProvider';
import { AccessClosedPage } from '../pages/auth/AccessClosedPage';
import { usePageSeo } from '../utils/seo';

/** Stands in front of every page that needs a login, and sends people who may not see it to the right place. */
export function ProtectedRoute({
  children,
  permission,
  allowWithoutOrg = false,
  requireSuperAdmin = false,
}: {
  children: React.ReactNode;
  /** One code, or several where holding any one of them is enough. */
  permission?: string | string[];
  allowWithoutOrg?: boolean;
  requireSuperAdmin?: boolean;
}) {
  const { isLoading, isAuthenticated, isSuperAdmin, sessionExpired, serviceUnavailable, data, hasPermission } = useAuth();
  const location = useLocation();
  usePageSeo({ title: 'LedgerFlow', noindex: true });

  if (isLoading) {
    return (
      <div className="min-h-screen bg-surface-bg flex flex-col items-center justify-center gap-3">
        <LedgerFlowLogo size="lg" showText subtitle="Loading…" className="lf-breathe" />
      </div>
    );
  }

  if (serviceUnavailable) {
    return <Navigate to="/503" replace />;
  }

  if (!isAuthenticated) {
    if (requireSuperAdmin) return <Navigate to="/admin/login" replace />;
    return <Navigate to={sessionExpired ? '/session-expired' : '/login'} state={{ from: location }} replace />;
  }

  if (requireSuperAdmin) {
    if (!isSuperAdmin) {
      return <Navigate to="/403" replace />;
    }
    return <>{children}</>;
  }

  if (isSuperAdmin) {
    return <Navigate to="/admin" replace />;
  }

  if (!allowWithoutOrg && data?.closedAccess) {
    return <AccessClosedPage reason={data.closedAccess} />;
  }

  if (!allowWithoutOrg && data?.requiresOnboarding) {
    return <Navigate to="/onboarding" replace />;
  }

  if (permission && !hasPermission(...(Array.isArray(permission) ? permission : [permission]))) {
    return <Navigate to="/403" replace />;
  }

  return <>{children}</>;
}
