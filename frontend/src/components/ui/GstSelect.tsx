import { GST_OPTIONS, gstChoiceValue, parseGstChoice, type GstChoice } from '../../utils/gstOptions';
import { Select } from './Select';

interface GstSelectProps {
  value: GstChoice;
  onChange: (choice: GstChoice) => void;
  label?: string;
  size?: 'sm' | 'md';
  disabled?: boolean;
  error?: string;
  'aria-label'?: string;
}

/** The GST dropdown of a product or a line. */
export function GstSelect({ value, onChange, ...rest }: GstSelectProps) {
  const current = gstChoiceValue(value);
  // Older records may hold a rate that is no longer offered.
  const options = GST_OPTIONS.some((o) => o.value === current)
    ? GST_OPTIONS
    : [...GST_OPTIONS, { value: current, label: `GST @ ${Number(value.taxRate)}%` }];
  return (
    <Select
      {...rest}
      searchable={false}
      value={current}
      onChange={(e) => onChange(parseGstChoice(e.target.value))}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </Select>
  );
}
