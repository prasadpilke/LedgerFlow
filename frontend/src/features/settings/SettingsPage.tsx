import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Card, PageHeader, Sheet } from '../../components/ui/Card';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { Choice } from '../../components/ui/Tabs';
import { StateOptions } from '../../components/TaxPlaceFields';
import { Textarea } from '../../components/ui/Textarea';
import { ToggleRow } from '../../components/ui/ToggleSwitch';
import { useAuth } from '../../providers/AuthProvider';
import { useTheme } from '../../providers/ThemeProvider';
import { BUSINESS_TYPES } from '../../utils/businessTypes';
import { gstinProblem, stateOfGstin } from '../../utils/gstin';
import { BusinessLogo } from './BusinessLogo';
import { OrgSettingsPage, SettingsForm, useSaveBusiness, useSaveSettings, type OrgDetails } from './OrgSettingsPage';

export type SettingsTab = 'profile' | 'tax' | 'invoice' | 'preferences';

/** Settings of the business, its bills and the look of the app. */
export function SettingsPage({ activeTab = 'profile' }: { activeTab?: SettingsTab }) {
  switch (activeTab) {
    case 'profile':
      return (
        <OrgSettingsPage
          title="Business profile"
          subtitle="The name, address and contact details printed on your bills."
        >
          {(org) => (
            <>
              <ProfileForm saved={org.organization} currencyFixed={org.currencyFixed} />
              <BusinessLogo name={org.organization.name} logoUrl={org.organization.logoUrl} />
            </>
          )}
        </OrgSettingsPage>
      );
    case 'tax':
      return (
        <OrgSettingsPage
          title="GST details"
          subtitle="Your GSTIN puts GST on your bills. Without one, they are made without GST."
        >
          {(org) => <GstForm saved={org.organization} />}
        </OrgSettingsPage>
      );
    case 'invoice':
      return (
        <OrgSettingsPage title="Invoice settings" subtitle="Terms, bank details and notes printed on your bills.">
          {(org) => <InvoiceForm saved={org.invoiceSettings} />}
        </OrgSettingsPage>
      );
    case 'preferences':
      return <AppearancePage />;
  }
}

function ProfileForm({ saved, currencyFixed }: { saved: OrgDetails['organization']; currencyFixed: boolean }) {
  const saveMutation = useSaveBusiness();
  const [form, setForm] = useState({
    name: saved.name,
    businessType: saved.businessType,
    phone: saved.phone ?? '',
    email: saved.email ?? '',
    addressLine1: saved.addressLine1 ?? '',
    city: saved.city ?? '',
    state: saved.state ?? '',
    pinCode: saved.pinCode ?? '',
    currency: saved.currency,
  });
  const stateFromGstin = saved.gstRegistered && Boolean(saved.gstin);
  const field = (key: keyof typeof form) => ({
    value: form[key],
    onChange: (e: { target: { value: string } }) => setForm((p) => ({ ...p, [key]: e.target.value })),
  });

  return (
    <SettingsForm
      title="Your business"
      saveLabel="Save profile"
      isSaving={saveMutation.isPending}
      onSave={() => saveMutation.mutate({ ...form, ...(stateFromGstin && { state: undefined }) })}
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Input label="Business name" required {...field('name')} />
        <Select label="Kind of business" searchable={false} {...field('businessType')}>
          {BUSINESS_TYPES.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </Select>
        <Input label="Phone (optional)" type="tel" {...field('phone')} />
        <Input label="Email (optional)" type="email" {...field('email')} />
        <div className="sm:col-span-2">
          <Input label="Address (optional)" {...field('addressLine1')} />
        </div>
        <Input label="City (optional)" {...field('city')} />
        <Select
          label="State"
          disabled={stateFromGstin}
          description={stateFromGstin ? 'Comes from your GSTIN' : 'Decides which GST goes on a bill later on'}
          {...field('state')}
          value={stateFromGstin ? (saved.state ?? '') : form.state}
        >
          {StateOptions({ current: form.state })}
        </Select>
        <Input label="PIN code (optional)" inputMode="numeric" {...field('pinCode')} />
        <Select
          label="Currency"
          searchable={false}
          disabled={currencyFixed}
          description={currencyFixed ? 'Fixed, because there are bills in it' : undefined}
          {...field('currency')}
        >
          <option value="INR">Indian rupee (₹)</option>
          <option value="USD">US dollar ($)</option>
        </Select>
      </div>
    </SettingsForm>
  );
}

function GstForm({ saved }: { saved: OrgDetails['organization'] }) {
  const saveMutation = useSaveBusiness();
  const [registered, setRegistered] = useState(saved.gstRegistered);
  const [gstin, setGstin] = useState(saved.gstin ?? '');
  const problem = gstin.length === 15 ? gstinProblem(gstin) : null;
  const state = gstin.length === 15 && !problem ? stateOfGstin(gstin) : null;

  return (
    <SettingsForm
      title="GST"
      saveLabel="Save GST details"
      isSaving={saveMutation.isPending}
      onSave={() => saveMutation.mutate(registered ? { gstRegistered: true, gstin } : { gstRegistered: false })}
    >
      <ToggleRow label="This business is registered for GST" checked={registered} onChange={setRegistered} />
      {registered && (
        <div className="sm:max-w-sm">
          <Input
            label="GSTIN"
            required
            placeholder="29ABCDE1234F1ZW"
            maxLength={15}
            error={problem ?? undefined}
            description={
              state
                ? `Your state is ${state}. Customers there are charged CGST and SGST, all others IGST.`
                : 'Your state comes from its first two digits'
            }
            value={gstin}
            onChange={(e) => setGstin(e.target.value.toUpperCase().replace(/\s/g, ''))}
          />
        </div>
      )}
    </SettingsForm>
  );
}

const MORE_FOR_BILLS = [
  { to: '/settings/document-designer', label: 'Document design', about: 'Layout, paper size and columns' },
  { to: '/settings/numbering', label: 'Numbering', about: 'The letters in front of each bill number' },
  { to: '/settings/signatory', label: 'Signatory', about: 'The words under the signature' },
  { to: '/digital-signature', label: 'Digital signature', about: 'Pictures of your signature and stamp' },
];

function InvoiceForm({ saved }: { saved: OrgDetails['invoiceSettings'] }) {
  const { hasPermission } = useAuth();
  const saveMutation = useSaveSettings();
  const [form, setForm] = useState({
    defaultPaymentTerms: saved.defaultPaymentTerms ?? '',
    defaultNotes: saved.defaultNotes ?? '',
    bankDetails: saved.bankDetails ?? '',
    footerText: saved.footerText ?? '',
    showBankDetails: saved.showBankDetails,
  });
  const set = (patch: Partial<typeof form>) => setForm((p) => ({ ...p, ...patch }));

  return (
    <>
      <SettingsForm
        title="Printed on your bills"
        saveLabel="Save invoice settings"
        isSaving={saveMutation.isPending}
        onSave={() => saveMutation.mutate(form)}
      >
        <Input
          label="Payment terms (optional)"
          placeholder="Pay within 15 days"
          description="Used on a bill that has no terms of its own"
          maxLength={100}
          value={form.defaultPaymentTerms}
          onChange={(e) => set({ defaultPaymentTerms: e.target.value })}
        />
        <Textarea
          label="Note to the customer (optional)"
          placeholder="Used on a bill that has no note of its own"
          value={form.defaultNotes}
          onChange={(e) => set({ defaultNotes: e.target.value })}
        />
        <Textarea
          label="Bank details (optional)"
          placeholder={'Account name and number\nBank, branch and IFSC\nUPI ID'}
          value={form.bankDetails}
          onChange={(e) => set({ bankDetails: e.target.value })}
        />
        <Input
          label="Last line of the bill (optional)"
          placeholder="Thank you, please visit again"
          value={form.footerText}
          onChange={(e) => set({ footerText: e.target.value })}
        />
        <div className="divide-y divide-line border-y border-line">
          <ToggleRow
            label="Print the bank details"
            checked={form.showBankDetails}
            onChange={(showBankDetails) => set({ showBankDetails })}
          />
        </div>
      </SettingsForm>

      {hasPermission('settings:edit') && (
        <Sheet title="More for your bills">
          <ul className="divide-y divide-line">
            {MORE_FOR_BILLS.map((l) => (
              <li key={l.to}>
                <Link to={l.to} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-surface-subtle">
                  <span className="text-sm">
                    <span className="block font-semibold text-ink">{l.label}</span>
                    <span className="block text-ink-secondary">{l.about}</span>
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-ink-secondary" />
                </Link>
              </li>
            ))}
          </ul>
        </Sheet>
      )}
    </>
  );
}

function AppearancePage() {
  const { theme, setTheme } = useTheme();
  return (
    <div className="space-y-5 max-w-3xl">
      <PageHeader title="Appearance" subtitle="Only for you. Everyone else keeps their own choice." />
      <Card className="p-4">
        <p className="mb-1 text-sm font-medium text-ink">Colours of the screen</p>
        <Choice
          label="Colours of the screen"
          className="max-w-xs"
          options={[
            { id: 'light', label: 'Light' },
            { id: 'dark', label: 'Dark' },
          ]}
          value={theme}
          onChange={setTheme}
        />
      </Card>
    </div>
  );
}
