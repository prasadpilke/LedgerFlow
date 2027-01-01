import type { Path, UseFormReturn } from 'react-hook-form';
import { z } from 'zod';
import { gstinProblem, stateOfGstin } from '../utils/gstin';
import { INDIAN_STATES } from '../utils/indianStates';
import { Input } from './ui/Input';
import { Select } from './ui/Select';

export const OUTSIDE_INDIA = 'Outside India';

/** For the schema of a form with these fields. */
export const gstinField = z
  .string()
  .trim()
  .toUpperCase()
  .superRefine((value, ctx) => {
    const problem = gstinProblem(value);
    if (problem) ctx.addIssue({ code: 'custom', message: problem });
  })
  .optional();

/** Every state, and the saved value when it was typed by hand earlier. */
export function StateOptions({ current, abroad = false }: { current?: string; abroad?: boolean }) {
  const known = current === OUTSIDE_INDIA ? abroad : INDIAN_STATES.includes(current ?? '');
  return (
    <>
      <option value="">Choose a state</option>
      {current && !known && <option value={current}>{current}</option>}
      {INDIAN_STATES.map((s) => (
        <option key={s} value={s}>
          {s}
        </option>
      ))}
      {abroad && <option value={OUTSIDE_INDIA}>{OUTSIDE_INDIA}</option>}
    </>
  );
}

/** GSTIN and state of a customer or supplier. The GSTIN says which state it is, so it fills that in. */
export function TaxPlaceFields<V extends { gstin?: string; state?: string }>({ form }: { form: UseFormReturn<V> }) {
  const gstinName = 'gstin' as Path<V>;
  const stateName = 'state' as Path<V>;
  const gstin = String(form.watch(gstinName) ?? '').trim().toUpperCase();
  const state = String(form.watch(stateName) ?? '');
  const problem = gstin.length === 15 || form.formState.isSubmitted ? gstinProblem(gstin) : null;
  const ownState = problem ? null : stateOfGstin(gstin);

  return (
    <>
      <Input
        label="GSTIN (optional)"
        placeholder="29ABCDE1234F1ZW"
        maxLength={15}
        error={problem ?? undefined}
        {...form.register(gstinName, {
          onChange: (e: { target: { value: string } }) => {
            const typed = e.target.value.trim().toUpperCase();
            const found = typed.length === 15 && !gstinProblem(typed) ? stateOfGstin(typed) : null;
            if (found) form.setValue(stateName, found as never, { shouldDirty: true });
          },
        })}
      />
      <Select
        label="State"
        value={state}
        onChange={(e) => form.setValue(stateName, e.target.value as never, { shouldDirty: true })}
        error={ownState && state && state !== ownState ? `This GSTIN belongs to ${ownState}` : undefined}
      >
        {StateOptions({ current: state, abroad: true })}
      </Select>
    </>
  );
}
