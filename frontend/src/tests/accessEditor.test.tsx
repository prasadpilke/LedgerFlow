import { fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { AccessEditor, areasOpenTo, type PermissionFeature } from '../features/settings/AccessEditor';

const FEATURES: PermissionFeature[] = [
  { key: 'invoices', group: 'Sales', label: 'Invoices', actions: ['view', 'create', 'edit', 'delete'] },
  { key: 'pos', group: 'Sales', label: 'POS', actions: ['view', 'create'] },
];

function Harness({ initial = [], canGrant }: { initial?: string[]; canGrant?: (code: string) => boolean }) {
  const [value, setValue] = useState<string[]>(initial);
  return (
    <>
      <AccessEditor features={FEATURES} value={value} onChange={setValue} canGrant={canGrant} />
      <output data-testid="codes">{[...value].sort().join(',')}</output>
    </>
  );
}

const codes = () => screen.getByTestId('codes').textContent;
const word = (action: string) => screen.getByRole('button', { name: `Invoices: ${action}` });
const level = (name: string) =>
  within(screen.getByRole('radiogroup', { name: 'Sell, all at once' })).getByRole('radio', { name });

describe('What a staff member may do', () => {
  it('gives a whole area at once, and shows when a word was taken away again', () => {
    render(<Harness />);
    expect(level('Nothing')).toBeChecked();
    fireEvent.click(level('Everything'));
    expect(codes()).toBe('invoices:create,invoices:delete,invoices:edit,invoices:view,pos:create,pos:view');
    expect(level('Everything')).toBeChecked();
    fireEvent.click(word('delete'));
    expect(word('delete')).toHaveAttribute('aria-pressed', 'false');
    expect(level('Everything')).not.toBeChecked();
  });

  it('adds See with Add, and removing See removes the rest', () => {
    render(<Harness />);
    fireEvent.click(word('add'));
    expect(codes()).toBe('invoices:create,invoices:view');
    fireEvent.click(word('see'));
    expect(codes()).toBe('');
  });

  it('lets someone look and nothing more with "Only see"', () => {
    render(<Harness initial={['invoices:view', 'invoices:delete']} />);
    fireEvent.click(level('Only see'));
    expect(codes()).toBe('invoices:view,pos:view');
    fireEvent.click(level('Nothing'));
    expect(codes()).toBe('');
  });

  it('never grants more than the person editing may grant', () => {
    render(<Harness canGrant={(code) => code !== 'invoices:delete'} />);
    expect(word('delete')).toBeDisabled();
    fireEvent.click(level('Everything'));
    expect(codes()).toBe('invoices:create,invoices:edit,invoices:view,pos:create,pos:view');
  });

  it('names the parts of the menu that open', () => {
    expect(areasOpenTo(['invoices:view', 'products:view']).map((a) => a.label)).toEqual(
      expect.arrayContaining(['Sell', 'Stock']),
    );
    expect(areasOpenTo(['invoices:view']).map((a) => a.label)).not.toContain('Setup');
  });
});
