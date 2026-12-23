import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { PermissionMatrix, type PermissionFeature } from '../features/settings/PermissionMatrix';

const FEATURES: PermissionFeature[] = [
  { key: 'invoices', group: 'Sales', label: 'Invoices', actions: ['view', 'create', 'edit', 'delete'] },
  { key: 'pos', group: 'Sales', label: 'POS', actions: ['view', 'create'] },
];

function Harness({ initial = [], canGrant }: { initial?: string[]; canGrant?: (code: string) => boolean }) {
  const [value, setValue] = useState<string[]>(initial);
  return (
    <>
      <PermissionMatrix features={FEATURES} value={value} onChange={setValue} canGrant={canGrant} />
      <output data-testid="codes">{[...value].sort().join(',')}</output>
    </>
  );
}

const codes = () => screen.getByTestId('codes').textContent;
const full = () => screen.getByRole('switch', { name: 'Full access to Invoices' });
const box = (action: string) => screen.getByRole('checkbox', { name: `Invoices: ${action}` });

describe('Staff permission matrix', () => {
  it('Full Access ticks every box, and unticking one turns Full Access off', () => {
    render(<Harness />);
    fireEvent.click(full());
    expect(codes()).toBe('invoices:create,invoices:delete,invoices:edit,invoices:view');
    expect(full()).toBeChecked();
    fireEvent.click(box('delete'));
    expect(full()).not.toBeChecked();
  });

  it('adds View with Create, and removing View removes the rest', () => {
    render(<Harness />);
    fireEvent.click(box('create'));
    expect(codes()).toBe('invoices:create,invoices:view');
    fireEvent.click(box('view'));
    expect(codes()).toBe('');
  });

  it('selects a whole column or the whole module from the header', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all view in Sales' }));
    expect(codes()).toBe('invoices:view,pos:view');
    fireEvent.click(screen.getByRole('switch', { name: 'Full access to all Sales' }));
    expect(codes()).toBe('invoices:create,invoices:delete,invoices:edit,invoices:view,pos:create,pos:view');
  });

  it('never grants more than the person editing may grant', () => {
    render(<Harness canGrant={(code) => code !== 'invoices:delete'} />);
    expect(box('delete')).toBeDisabled();
    fireEvent.click(full());
    expect(codes()).toBe('invoices:create,invoices:edit,invoices:view');
  });
});
