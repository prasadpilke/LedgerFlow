import { ChevronDown, ChevronsLeft, ChevronsRight, LogOut, X } from 'lucide-react';
import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation } from 'react-router-dom';
import { NAV_GROUPS, type NavGroup } from '../../config/appNavigation';
import { useAuth } from '../../providers/AuthProvider';
import { LedgerFlowLogo } from '../ui/Logo';

/** Grace period for the pointer to travel from a rail icon to its flyout. */
const FLYOUT_CLOSE_DELAY_MS = 140;

function matches(to: string, pathname: string): boolean {
  return pathname === to || pathname.startsWith(`${to}/`);
}

/** The most specific link for the current URL, so /purchases/orders does not also light /purchases. */
function findActive(groups: NavGroup[], pathname: string): { group?: string; to?: string } {
  let best: { group?: string; to?: string } = {};
  for (const group of groups) {
    for (const to of group.to ? [group.to] : (group.children ?? []).map((c) => c.to)) {
      if (matches(to, pathname) && to.length > (best.to?.length ?? 0)) best = { group: group.label, to };
    }
  }
  return best;
}

interface FlyoutState {
  group: NavGroup;
  anchor: DOMRect;
}

function RailFlyout({
  flyout,
  activeTo,
  onEnter,
  onLeave,
  onClose,
}: {
  flyout: FlyoutState;
  activeTo?: string;
  onEnter: () => void;
  onLeave: () => void;
  onClose: () => void;
}) {
  const { group } = flyout;
  // A group without children is a single link; its flyout only shows that link.
  const items = group.children ?? [{ label: group.label, to: group.to!, icon: group.icon }];
  // Rendered in a portal, so the scrolling rail cannot clip it; kept inside the viewport.
  const estimatedHeight = Math.min(items.length * 36 + 56, window.innerHeight - 16);
  const top = Math.max(8, Math.min(flyout.anchor.top, window.innerHeight - estimatedHeight - 8));

  return createPortal(
    <div
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      // The left padding is part of the hover area: it bridges the gap between rail and card.
      className="fixed z-50 pl-2 no-print lf-flyout-in"
      style={{ top, left: flyout.anchor.right }}
    >
      <div
        role="menu"
        aria-label={group.label}
        className="w-60 max-h-[calc(100vh-16px)] overflow-y-auto rounded-lg border border-line bg-surface-elevated shadow-modal py-2"
      >
        {group.children && (
          <p className="px-4 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
            {group.label}
          </p>
        )}
        {items.map((child) => (
          <Link
            key={child.to}
            to={child.to}
            role="menuitem"
            onClick={onClose}
            className={`flex items-center gap-2.5 px-4 py-2 text-sm transition-colors ${
              activeTo === child.to
                ? 'bg-brand-light text-brand font-medium'
                : 'text-ink-secondary hover:bg-surface-subtle hover:text-ink'
            }`}
          >
            <child.icon className="h-4 w-4 shrink-0" strokeWidth={1.75} />
            <span className="truncate">{child.label}</span>
          </Link>
        ))}
      </div>
    </div>,
    document.body,
  );
}

export const Sidebar = memo(function Sidebar({
  expanded,
  onToggle,
  onLogout,
  onNavigate,
  mobile = false,
}: {
  expanded: boolean;
  onToggle: () => void;
  onLogout: () => void;
  onNavigate?: () => void;
  mobile?: boolean;
}) {
  const { activeOrg, hasPermission } = useAuth();
  const { pathname } = useLocation();

  const groups = useMemo(
    () =>
      NAV_GROUPS.map((group) =>
        group.children
          ? { ...group, children: group.children.filter((c) => !c.permission || hasPermission(...c.permission)) }
          : group,
      ).filter((g) => (g.children ? g.children.length > 0 : !g.permission || hasPermission(...g.permission))),
    [hasPermission],
  );

  const active = findActive(groups, pathname);
  const [openGroup, setOpenGroup] = useState<string | undefined>(active.group);
  const [flyout, setFlyout] = useState<FlyoutState | null>(null);
  const closeTimer = useRef<number | null>(null);

  useEffect(() => setOpenGroup(active.group), [active.group]);
  useEffect(() => setFlyout(null), [pathname, expanded]);
  useEffect(
    () => () => {
      if (closeTimer.current) window.clearTimeout(closeTimer.current);
    },
    [],
  );
  useEffect(() => {
    if (!flyout) return undefined;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setFlyout(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [flyout]);

  const cancelClose = () => {
    if (closeTimer.current) window.clearTimeout(closeTimer.current);
    closeTimer.current = null;
  };
  const scheduleClose = () => {
    cancelClose();
    closeTimer.current = window.setTimeout(() => setFlyout(null), FLYOUT_CLOSE_DELAY_MS);
  };
  const openFlyout = (group: NavGroup, el: HTMLElement) => {
    cancelClose();
    setFlyout({ group, anchor: el.getBoundingClientRect() });
  };

  const itemClass = (isActive: boolean) =>
    `w-full flex items-center h-10 rounded-md text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 ${
      expanded ? 'gap-3 px-3' : 'justify-center'
    } ${isActive ? 'bg-brand text-brand-on' : 'text-ink-secondary hover:bg-surface-subtle hover:text-ink'}`;

  return (
    <div className="h-full flex flex-col bg-surface border-r border-line">
      <div className={`h-16 shrink-0 flex items-center border-b border-line ${expanded ? 'px-4' : 'justify-center'}`}>
        <Link to="/dashboard" onClick={onNavigate} aria-label="Dashboard" className="min-w-0">
          <LedgerFlowLogo size="sm" showText={expanded} subtitle={activeOrg?.organizationName || 'Workspace'} />
        </Link>
      </div>
      <div className={`px-2.5 pt-2 shrink-0 flex ${expanded ? 'justify-end' : 'justify-center'}`}>
        <button
          type="button"
          onClick={onToggle}
          aria-label={mobile ? 'Close navigation' : expanded ? 'Collapse sidebar' : 'Expand sidebar'}
          aria-expanded={mobile ? undefined : expanded}
          className="h-8 w-8 inline-flex items-center justify-center rounded-md text-ink-secondary hover:bg-surface-subtle hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
        >
          {mobile ? (
            <X className="h-5 w-5" strokeWidth={1.75} />
          ) : expanded ? (
            <ChevronsLeft className="h-5 w-5" strokeWidth={1.75} />
          ) : (
            <ChevronsRight className="h-5 w-5" strokeWidth={1.75} />
          )}
        </button>
      </div>

      <nav aria-label="Workspace" className="flex-1 overflow-y-auto overflow-x-hidden px-2.5 py-2 space-y-0.5 [scrollbar-width:none]">
        {groups.map((group) => {
          const isActive = active.group === group.label;
          const Icon = group.icon;
          const inner = (
            <>
              <Icon className="h-[18px] w-[18px] shrink-0" strokeWidth={1.75} />
              {expanded && <span className="flex-1 text-left leading-tight">{group.label}</span>}
            </>
          );

          if (group.to) {
            return (
              <Link
                key={group.label}
                to={group.to}
                onClick={onNavigate}
                onMouseEnter={(e) => !expanded && openFlyout(group, e.currentTarget)}
                onMouseLeave={() => !expanded && scheduleClose()}
                aria-label={group.label}
                aria-current={isActive ? 'page' : undefined}
                className={itemClass(isActive)}
              >
                {inner}
              </Link>
            );
          }

          const isOpen = expanded && openGroup === group.label;
          return (
            <React.Fragment key={group.label}>
              <button
                type="button"
                aria-label={group.label}
                aria-haspopup={expanded ? undefined : 'menu'}
                aria-expanded={expanded ? isOpen : flyout?.group.label === group.label}
                onClick={(e) =>
                  expanded
                    ? setOpenGroup(isOpen ? undefined : group.label)
                    : openFlyout(group, e.currentTarget)
                }
                onMouseEnter={(e) => !expanded && openFlyout(group, e.currentTarget)}
                onMouseLeave={() => !expanded && scheduleClose()}
                className={itemClass(isActive)}
              >
                {inner}
                {expanded && (
                  <ChevronDown
                    className={`h-4 w-4 shrink-0 transition-transform duration-150 ${isOpen ? 'rotate-180' : ''}`}
                    strokeWidth={1.75}
                  />
                )}
              </button>
              {isOpen && (
                <div className="py-1 ml-[21px] border-l border-line space-y-0.5">
                  {group.children?.map((child) => (
                    <Link
                      key={child.to}
                      to={child.to}
                      onClick={onNavigate}
                      aria-current={active.to === child.to ? 'page' : undefined}
                      className={`flex items-center gap-2.5 pl-3 pr-2 py-1.5 rounded-r-md text-[13px] leading-tight transition-colors ${
                        active.to === child.to
                          ? 'bg-brand-light text-brand font-medium'
                          : 'text-ink-secondary hover:bg-surface-subtle hover:text-ink'
                      }`}
                    >
                      <child.icon className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                      <span>{child.label}</span>
                    </Link>
                  ))}
                </div>
              )}
            </React.Fragment>
          );
        })}
      </nav>

      <div className="px-2.5 py-2.5 border-t border-line shrink-0">
        <button
          type="button"
          onClick={onLogout}
          aria-label="Log out"
          title={expanded ? undefined : 'Log out'}
          className={itemClass(false)}
        >
          <LogOut className="h-[18px] w-[18px] shrink-0" strokeWidth={1.75} />
          {expanded && <span>Log Out</span>}
        </button>
      </div>

      {flyout && !expanded && (
        <RailFlyout
          flyout={flyout}
          activeTo={active.to}
          onEnter={cancelClose}
          onLeave={scheduleClose}
          onClose={() => setFlyout(null)}
        />
      )}
    </div>
  );
});
