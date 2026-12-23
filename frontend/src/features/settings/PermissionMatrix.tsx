import { ChevronDown } from 'lucide-react';
import { useState } from 'react';

export type PermissionAction = 'view' | 'create' | 'edit' | 'delete';

export interface PermissionFeature {
  key: string;
  group: string;
  label: string;
  actions: PermissionAction[];
}

const ACTIONS: PermissionAction[] = ['view', 'create', 'edit', 'delete'];

function Toggle({
  checked,
  disabled,
  label,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-5 w-9 rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 disabled:opacity-50 disabled:cursor-not-allowed ${
        checked ? 'bg-brand' : 'bg-line-strong'
      }`}
    >
      <span
        className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-[#FFFFFF] shadow transition-transform ${
          checked ? 'translate-x-4' : ''
        }`}
      />
    </button>
  );
}

/**
 * Accordion per module; each holds a grid of features x Full Access / View / Create / Edit / Delete.
 * "Full Access" is derived from the four boxes, so the two can never disagree.
 */
export function PermissionMatrix({
  features,
  value,
  onChange,
  disabled = false,
  canGrant = () => true,
}: {
  features: PermissionFeature[];
  value: string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
  canGrant?: (code: string) => boolean;
}) {
  const groups = Array.from(new Set(features.map((f) => f.group)));
  const [open, setOpen] = useState<string[]>(groups.slice(0, 1));
  const granted = new Set(value);

  const codesOf = (list: PermissionFeature[], action?: PermissionAction) =>
    list
      .flatMap((f) => f.actions.filter((a) => !action || a === action).map((a) => `${f.key}:${a}`))
      .filter(canGrant);

  const hasAll = (codes: string[]) => codes.length > 0 && codes.every((c) => granted.has(c));

  const setCodes = (codes: string[], on: boolean) => {
    const next = new Set(granted);
    for (const code of codes) {
      const [key, action] = code.split(':');
      const feature = features.find((f) => f.key === key);
      if (on) {
        next.add(code);
        // Creating, editing or deleting needs view
        if (feature?.actions.includes('view')) next.add(`${key}:view`);
      } else {
        next.delete(code);
        if (action === 'view') ACTIONS.forEach((a) => next.delete(`${key}:${a}`));
      }
    }
    onChange(Array.from(next));
  };

  return (
    <div className="space-y-3">
      {groups.map((group) => {
        const rows = features.filter((f) => f.group === group);
        const isOpen = open.includes(group);
        const all = codesOf(rows);
        const total = rows.reduce((n, f) => n + f.actions.length, 0);
        const count = rows.reduce((n, f) => n + f.actions.filter((a) => granted.has(`${f.key}:${a}`)).length, 0);
        return (
          <section key={group} className="border border-line rounded-lg overflow-hidden">
            <button
              type="button"
              aria-expanded={isOpen}
              onClick={() => setOpen((prev) => (isOpen ? prev.filter((g) => g !== group) : [...prev, group]))}
              className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-surface-bg transition-colors"
            >
              <span className="text-sm font-semibold text-ink">{group}</span>
              <span className="text-xs text-ink-secondary">
                {count === 0 ? 'No access' : count === total ? 'Full access' : `${count} of ${total} allowed`}
              </span>
              <ChevronDown
                className={`ml-auto h-4 w-4 text-ink-secondary transition-transform duration-150 ${isOpen ? 'rotate-180' : ''}`}
                strokeWidth={1.75}
              />
            </button>
            {isOpen && (
              <div className="overflow-x-auto border-t border-line">
                <table className="w-full text-sm min-w-[600px]">
                  <thead className="bg-surface-bg">
                    <tr className="text-xs font-semibold text-ink-secondary">
                      <th className="px-4 py-2.5 text-left font-semibold">Feature</th>
                      <th className="px-3 py-2.5 font-semibold">
                        <span className="inline-flex items-center gap-2">
                          Full Access
                          <Toggle
                            label={`Full access to all ${group}`}
                            checked={hasAll(all)}
                            disabled={disabled || all.length === 0}
                            onChange={(on) => setCodes(all, on)}
                          />
                        </span>
                      </th>
                      {ACTIONS.map((action) => {
                        const column = codesOf(rows, action);
                        return (
                          <th key={action} className="px-3 py-2.5 font-semibold capitalize">
                            <label className="inline-flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                aria-label={`Select all ${action} in ${group}`}
                                checked={hasAll(column)}
                                disabled={disabled || column.length === 0}
                                onChange={(e) => setCodes(column, e.target.checked)}
                              />
                              {action}
                            </label>
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {rows.map((f) => (
                      <tr key={f.key}>
                        <td className="px-4 py-2.5 font-medium text-ink">{f.label}</td>
                        <td className="px-3 py-2.5 text-center">
                          <Toggle
                            label={`Full access to ${f.label}`}
                            checked={hasAll(codesOf([f]))}
                            disabled={disabled || codesOf([f]).length === 0}
                            onChange={(on) => setCodes(codesOf([f]), on)}
                          />
                        </td>
                        {ACTIONS.map((action) => {
                          const code = `${f.key}:${action}`;
                          return (
                            <td key={action} className="px-3 py-2.5 text-center">
                              {f.actions.includes(action) ? (
                                <input
                                  type="checkbox"
                                  aria-label={`${f.label}: ${action}`}
                                  className="h-4 w-4"
                                  checked={granted.has(code)}
                                  disabled={disabled || !canGrant(code)}
                                  onChange={(e) => setCodes([code], e.target.checked)}
                                />
                              ) : (
                                <span className="text-ink-muted" aria-hidden="true">
                                  –
                                </span>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
