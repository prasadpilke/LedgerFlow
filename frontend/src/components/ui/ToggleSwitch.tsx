interface ToggleSwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
}

/** An on and off switch. */
export function ToggleSwitch({ checked, onChange, label, disabled }: ToggleSwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-6 w-11 shrink-0 rounded-md border transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
        checked ? 'bg-brand border-brand' : 'bg-surface-subtle border-line-strong'
      }`}
    >
      <span
        className={`absolute top-0.5 left-0.5 h-[18px] w-[18px] rounded border border-line bg-white transition-transform ${
          checked ? 'translate-x-5' : ''
        }`}
      />
    </button>
  );
}

/** A switch at the end of its own line, with its name and what it does in front of it. */
export function ToggleRow({ label, about, checked, onChange }: ToggleSwitchProps & { about?: string }) {
  return (
    <label className="flex items-center justify-between gap-4 py-3 cursor-pointer">
      <span className="text-sm">
        <span className="block font-medium text-ink">{label}</span>
        {about && <span className="block text-ink-secondary">{about}</span>}
      </span>
      <ToggleSwitch label={label} checked={checked} onChange={onChange} />
    </label>
  );
}
