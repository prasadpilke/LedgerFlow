import { Building2, Check, ChevronDown, Loader2, Plus } from 'lucide-react';
import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useDismiss } from '../../hooks/useDismiss';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';

/** Top-right business switcher. Switching drops every cached record of the previous business. */
export function CompanySwitcher() {
  const { data, activeOrg, switchOrganization } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [switchingTo, setSwitchingTo] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useDismiss(ref, open, () => setOpen(false));

  if (!data || data.memberships.length === 0) return null;

  const handleSelect = async (id: string, name: string) => {
    if (id === data.activeOrganizationId) {
      setOpen(false);
      return;
    }
    setSwitchingTo(id);
    try {
      // Leave the current record page first: its id belongs to the previous business.
      navigate('/dashboard');
      await switchOrganization(id);
      showToast('success', `Switched to ${name}`);
    } catch {
      showToast('error', 'Unable to switch business');
    } finally {
      setSwitchingTo(null);
      setOpen(false);
    }
  };

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label="Switch business"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="h-9 max-w-[96px] sm:max-w-[210px] inline-flex items-center gap-2 px-2.5 sm:px-3 rounded-md border border-line-strong bg-surface text-sm font-medium text-ink hover:bg-surface-subtle transition-colors"
      >
        <Building2 className="hidden sm:block h-4 w-4 shrink-0 text-ink-secondary" strokeWidth={1.75} />
        <span className="truncate">{activeOrg?.organizationName ?? 'Select business'}</span>
        <ChevronDown className="h-4 w-4 shrink-0 text-ink-muted" strokeWidth={1.75} />
      </button>
      {open && (
        <div
          role="menu"
          aria-label="Businesses"
          className="absolute right-0 mt-1.5 w-72 max-w-[calc(100vw-2rem)] rounded-lg border border-line bg-surface-elevated shadow-modal z-50 overflow-hidden lf-pop-in"
        >
          <p className="px-4 pt-3 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
            Your businesses
          </p>
          <div className="max-h-72 overflow-y-auto">
            {data.memberships.map((m) => {
              const isActive = m.organizationId === data.activeOrganizationId;
              const detail = [m.isOwner ? 'Owner' : 'Staff', m.gstin || m.city].filter(Boolean).join(' · ');
              return (
                <button
                  key={m.organizationId}
                  type="button"
                  role="menuitemradio"
                  aria-checked={isActive}
                  disabled={switchingTo !== null}
                  onClick={() => handleSelect(m.organizationId, m.organizationName)}
                  className={`w-full flex items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors disabled:opacity-60 ${
                    isActive ? 'bg-brand-light' : 'hover:bg-surface-subtle'
                  }`}
                >
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-ink truncate">{m.organizationName}</span>
                    <span className="block text-xs text-ink-secondary truncate">{detail}</span>
                  </span>
                  {switchingTo === m.organizationId ? (
                    <Loader2 className="h-4 w-4 animate-spin text-ink-secondary" />
                  ) : (
                    isActive && <Check className="h-4 w-4 shrink-0 text-ink" strokeWidth={2} />
                  )}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              navigate('/onboarding?mode=new');
            }}
            className="w-full flex items-center gap-2 px-4 py-3 border-t border-line text-sm font-medium text-brand hover:bg-surface-subtle"
          >
            <Plus className="h-4 w-4" strokeWidth={2} />
            Add another business
          </button>
        </div>
      )}
    </div>
  );
}
