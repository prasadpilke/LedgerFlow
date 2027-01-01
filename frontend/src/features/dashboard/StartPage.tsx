import { Navigate } from 'react-router-dom';
import { useWorkAreas } from '../../hooks/useWorkAreas';
import { useAuth } from '../../providers/AuthProvider';
import { DashboardPage } from './DashboardPage';

/** Where a login lands: the overview, or for someone without it the first page of their own work. */
export function StartPage() {
  const { hasPermission } = useAuth();
  const areas = useWorkAreas();
  if (hasPermission('dashboard:view')) return <DashboardPage />;
  const start = areas.find((a) => a.id !== 'today') ?? areas[0]!;
  return <Navigate to={start.links[0]!.to} replace />;
}
