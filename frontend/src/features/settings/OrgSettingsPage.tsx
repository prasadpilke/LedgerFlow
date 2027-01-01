import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { BillDesign, PaperSize } from '../../components/BillPaper';
import { Button } from '../../components/ui/Button';
import { PageHeader, Sheet } from '../../components/ui/Card';
import { LoadError } from '../../components/ui/LoadError';
import { syncEntity } from '../../lib/syncCache';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';

/** What the server keeps about the active business. */
export interface OrgDetails {
  organization: {
    name: string;
    businessType: string;
    email: string | null;
    phone: string | null;
    addressLine1: string | null;
    addressLine2: string | null;
    city: string | null;
    state: string | null;
    pinCode: string | null;
    gstRegistered: boolean;
    gstin: string | null;
    currency: string;
    logoUrl: string | null;
  };
  /** There are bills already, so the currency stays. */
  currencyFixed: boolean;
  settings: {
    allowNegativeStock: boolean;
    blockExpiredSales: boolean;
    discountApprovalThreshold: string;
    periodLockDate: string | null;
  };
  invoiceSettings: {
    invoicePrefix: string;
    purchasePrefix: string;
    seriesConfig: Record<string, { prefix?: string; fyReset?: boolean }>;
    defaultPaymentTerms: string | null;
    defaultNotes: string | null;
    showBusinessAddress: boolean;
    showBankDetails: boolean;
    bankDetails: string | null;
    footerText: string | null;
    signatureLabel: string | null;
    showSignature: boolean;
    printTemplate: BillDesign;
    paperSize: PaperSize;
    /** For counter bills. Null means the same paper as all others. */
    counterPaperSize: PaperSize | null;
    visibleFields: Record<string, boolean>;
  };
}

/**
 * A settings page. Its form only appears once the saved values are here, so nobody can save a
 * half-loaded page over them.
 */
export function OrgSettingsPage({
  title,
  subtitle,
  actions,
  className = 'max-w-3xl',
  children,
}: {
  title: string;
  subtitle: string;
  actions?: ReactNode;
  className?: string;
  children: (org: OrgDetails) => ReactNode;
}) {
  const { activeOrg } = useAuth();
  const orgQ = useQuery({
    queryKey: ['org-current', activeOrg?.organizationId],
    queryFn: () => apiClient.get<OrgDetails>('/organizations/current'),
  });

  return (
    <div className={`space-y-5 ${className}`}>
      <PageHeader title={title} subtitle={subtitle} actions={actions} />
      {orgQ.isError && <LoadError onRetry={() => void orgQ.refetch()} />}
      {orgQ.isLoading && <p className="py-8 text-center text-sm text-ink-secondary">Loading…</p>}
      {orgQ.data && children(orgQ.data)}
    </div>
  );
}

/** The sheet a settings form lies on. Somebody who may only look at settings cannot type in it. */
export function SettingsForm({
  title,
  saveLabel,
  isSaving,
  onSave,
  children,
}: {
  title: string;
  saveLabel: string;
  isSaving: boolean;
  onSave: () => void;
  children: ReactNode;
}) {
  const canEdit = useAuth().hasPermission('settings:edit');
  return (
    <Sheet title={title}>
      <form
        className="p-4 space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          onSave();
        }}
      >
        <fieldset disabled={!canEdit} className="min-w-0 space-y-4">
          {children}
        </fieldset>
        {canEdit ? (
          <div className="flex justify-end">
            <Button type="submit" isLoading={isSaving}>
              {saveLabel}
            </Button>
          </div>
        ) : (
          <p className="text-sm text-ink-secondary">You can look at these settings but not change them.</p>
        )}
      </form>
    </Sheet>
  );
}

/** Saves some of the settings. The ones left out keep their value. */
export function useSaveSettings() {
  const { activeOrg } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: Partial<OrgDetails['settings'] & OrgDetails['invoiceSettings']>) =>
      apiClient.put('/organizations/settings', patch),
    onSuccess: () => {
      syncEntity(qc, 'settings', { businessId: activeOrg?.organizationId });
      void qc.invalidateQueries({ queryKey: ['invoice-detail'] });
      showToast('success', 'Settings saved');
    },
    onError: (err) => showToast('error', 'The settings were not saved', apiErrorMessage(err)),
  });
}

/** Saves some of the details of the business itself, such as its name or GSTIN. */
export function useSaveBusiness() {
  const { activeOrg, refreshSession } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (patch: Partial<OrgDetails['organization']>) => {
      const saved = await apiClient.put<OrgDetails['organization']>('/organizations/current', patch);
      await refreshSession({ silent: true });
      return saved;
    },
    onSuccess: () => {
      syncEntity(qc, 'settings', { businessId: activeOrg?.organizationId });
      void qc.invalidateQueries({ queryKey: ['invoice-detail'] });
      showToast('success', 'Business details saved');
    },
    onError: (err) => showToast('error', 'The details were not saved', apiErrorMessage(err)),
  });
}
