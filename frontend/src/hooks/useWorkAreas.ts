import { useMemo } from 'react';
import { areasFor, QUICK_CREATE_GROUPS, type WorkArea } from '../config/appNavigation';
import { useAuth } from '../providers/AuthProvider';

/** The areas and pages this person may open. Areas with nothing in them are left out. */
export function useWorkAreas(): WorkArea[] {
  const { hasPermission } = useAuth();
  return useMemo(() => areasFor(hasPermission), [hasPermission]);
}

/** What this person may create, grouped by area. */
export function useQuickCreate() {
  const { hasPermission } = useAuth();
  return useMemo(
    () =>
      QUICK_CREATE_GROUPS.map((g) => ({
        ...g,
        items: g.items.filter((i) => hasPermission(...i.permission)),
      })).filter((g) => g.items.length > 0),
    [hasPermission],
  );
}
