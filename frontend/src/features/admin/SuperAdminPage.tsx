import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { PageHeader, Totals } from '../../components/ui/Card';
import { DataTable, type ColumnDef } from '../../components/ui/DataTable';
import { LoadError } from '../../components/ui/LoadError';
import { ConfirmDialog, Modal } from '../../components/ui/Modal';
import { Select } from '../../components/ui/Select';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import type { PaginatedData } from '../../types/api';
import { codeLabel, formatCurrency, formatDate, formatDateTime, formatMobile } from '../../utils/format';
import { profitShareQuery, SuperAdminProfitTab } from './SuperAdminProfitTab';

export type AdminSection = 'businesses' | 'profit-share' | 'new-customers' | 'activity';

type AccountStatus = 'active' | 'suspended' | 'pending_verification';

interface OverviewResponse {
  kpis: {
    totalOrganizations: number;
    totalBusinessOwners: number;
    activeAccounts: number;
    suspendedAccounts: number;
    pendingVerificationAccounts: number;
    totalStaffSeats: number;
    signupsToday: number;
    signupsLast7Days: number;
    signupsLast30Days: number;
  };
  platformHealth: {
    database: string;
    apiStatus: string;
    checkedAt: string;
  };
}

interface EnquiryRow {
  id: string;
  fullName: string;
  companyName: string;
  email: string;
  phone: string;
  city: string;
  partnerType: string;
  message: string | null;
  createdAt: string;
}

const enquiryColumns: ColumnDef<EnquiryRow>[] = [
  { key: 'createdAt', header: 'Date', render: (r) => formatDate(r.createdAt) },
  {
    key: 'fullName',
    header: 'From',
    render: (r) => (
      <>
        <span className="font-semibold">{r.fullName}</span>
        <span className="block text-ink-secondary">{[r.companyName, r.city].filter(Boolean).join(', ')}</span>
      </>
    ),
  },
  {
    key: 'contact',
    header: 'Answer to',
    render: (r) => (
      <>
        <a href={`mailto:${r.email}`} className="text-brand hover:underline">
          {r.email}
        </a>
        <span className="block text-ink-secondary">{r.phone}</span>
      </>
    ),
  },
  { key: 'partnerType', header: 'Wants to be', render: (r) => codeLabel(r.partnerType) },
  {
    key: 'message',
    header: 'Message',
    render: (r) => <span className="block max-w-md whitespace-normal">{r.message || '-'}</span>,
  },
];

interface ActivityRow {
  eventType: string;
  actorName: string;
  actorEmail: string;
  organizationName: string;
  timestamp: string;
  status: string;
}

interface OwnerRow {
  organizationId: string;
  organizationName: string;
  businessType: string;
  gstin: string | null;
  location: string;
  ownerId: string;
  ownerName: string;
  ownerEmail: string;
  ownerPhone: string | null;
  emailVerified: boolean;
  accountStatus: AccountStatus;
  staffCount: number;
  totalInvoicesCount: number;
  totalProductsCount: number;
  salesThisYear: number;
  profitThisYear: number;
  createdAt: string;
  lastLoginAt: string | null;
}

interface OwnerDetailResponse {
  owner: {
    id: string;
    fullName: string;
    email: string;
    phone: string | null;
    emailVerified: boolean;
    isActive: boolean;
    lastLoginAt: string | null;
  };
  organization: {
    id: string;
    name: string;
    businessType: string;
    email: string | null;
    phone: string | null;
    location: string;
    gstRegistered: boolean;
    gstin: string | null;
    currency: string;
    isActive: boolean;
    createdAt: string;
  };
  accountStatus: AccountStatus;
  aggregates: {
    staffCount: number;
    totalInvoicesCount: number;
    totalProductsCount: number;
    salesThisYear: number;
    profitThisYear: number;
  };
  staff: Array<{
    userId: string;
    fullName: string;
    email: string;
    employeeCode: string | null;
    designation: string | null;
    isOwner: boolean;
    isActive: boolean;
    roles: string[];
    lastLoginAt: string | null;
  }>;
}

function AdminStatusBadge({ status }: { status: AccountStatus }) {
  if (status === 'suspended') return <Badge variant="danger">Suspended</Badge>;
  if (status === 'pending_verification') return <Badge variant="warning">Not verified yet</Badge>;
  return <Badge variant="success">Active</Badge>;
}

function Profit({ amount }: { amount: number }) {
  return (
    <span className={`font-semibold ${amount < 0 ? 'text-status-errorText' : 'text-status-successText'}`}>
      {formatCurrency(amount)}
    </span>
  );
}

/** How to reach an owner. Somebody who logs in with a mobile number may have no email. */
function Contact({ row }: { row: OwnerRow }) {
  const email = row.ownerEmail.includes('@') ? row.ownerEmail : null;
  return (
    <>
      {row.ownerPhone && <span className="block whitespace-nowrap">{formatMobile(row.ownerPhone)}</span>}
      {email && <span className="block text-ink-secondary [overflow-wrap:anywhere]">{email}</span>}
    </>
  );
}

const businessColumns: ColumnDef<OwnerRow>[] = [
  {
    key: 'organizationName',
    header: 'Business',
    render: (r) => (
      <>
        <span className="font-semibold">{r.organizationName}</span>
        <span className="block text-ink-secondary">
          {codeLabel(r.businessType)}, {r.location}
        </span>
      </>
    ),
  },
  {
    key: 'ownerName',
    header: 'Owner',
    render: (r) => (
      <>
        {r.ownerName}
        <span className="block text-ink-secondary">{formatMobile(r.ownerPhone) || r.ownerEmail}</span>
      </>
    ),
  },
  { key: 'salesThisYear', header: 'Sales this year', align: 'right', render: (r) => formatCurrency(r.salesThisYear) },
  { key: 'profitThisYear', header: 'Profit this year', align: 'right', render: (r) => <Profit amount={r.profitThisYear} /> },
  { key: 'totalInvoicesCount', header: 'Bills', align: 'right', render: (r) => r.totalInvoicesCount },
  { key: 'accountStatus', header: 'Account', render: (r) => <AdminStatusBadge status={r.accountStatus} /> },
  { key: 'createdAt', header: 'Joined', render: (r) => formatDate(r.createdAt) },
];

const newCustomerColumns: ColumnDef<OwnerRow>[] = [
  { key: 'ownerName', header: 'Customer', render: (r) => <span className="font-semibold">{r.ownerName}</span> },
  { key: 'contact', header: 'Contact', render: (r) => <Contact row={r} /> },
  {
    key: 'organizationName',
    header: 'Business',
    render: (r) => (
      <>
        {r.organizationName}
        <span className="block text-ink-secondary">{codeLabel(r.businessType)}</span>
      </>
    ),
  },
  {
    key: 'location',
    header: 'Place',
    render: (r) => (
      <>
        {r.location}
        {r.gstin && <span className="block text-ink-secondary">GSTIN {r.gstin}</span>}
      </>
    ),
  },
  { key: 'createdAt', header: 'Joined', render: (r) => formatDate(r.createdAt) },
  { key: 'lastLoginAt', header: 'Last login', render: (r) => (r.lastLoginAt ? formatDate(r.lastLoginAt) : 'Never') },
  { key: 'totalInvoicesCount', header: 'Bills made', align: 'right', render: (r) => r.totalInvoicesCount },
];

const activityColumns: ColumnDef<ActivityRow>[] = [
  { key: 'eventType', header: 'What happened', render: (r) => <span className="font-semibold">{codeLabel(r.eventType)}</span> },
  {
    key: 'actorName',
    header: 'Who',
    render: (r) => (
      <>
        {r.actorName}
        <span className="block text-ink-secondary">{r.actorEmail}</span>
      </>
    ),
  },
  { key: 'organizationName', header: 'Business', render: (r) => r.organizationName },
  {
    key: 'status',
    header: 'Account',
    render: (r) => <Badge variant={r.status === 'active' ? 'success' : 'danger'}>{codeLabel(r.status)}</Badge>,
  },
  { key: 'timestamp', header: 'When', render: (r) => formatDateTime(r.timestamp) },
];

/** All pages of the Super Admin. The section says which one is open. */
export function SuperAdminPage({ section }: { section: AdminSection }) {
  const { showToast } = useToast();
  const qc = useQueryClient();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | AccountStatus>('all');
  const [page, setPage] = useState(1);
  const [enquirySearch, setEnquirySearch] = useState('');
  const [enquiryPage, setEnquiryPage] = useState(1);
  const [selectedOrgId, setSelectedOrgId] = useState<string | null>(null);

  const isNew = section === 'new-customers';
  const [joinedInDays, setJoinedInDays] = useState('30');

  const overviewQ = useQuery({
    queryKey: ['admin-overview'],
    queryFn: () => apiClient.get<OverviewResponse>('/admin/overview'),
    enabled: section !== 'profit-share',
  });

  const moneyQ = useQuery({ ...profitShareQuery('fy'), enabled: section === 'businesses' });

  const ownersQ = useQuery({
    queryKey: ['admin-owners', page, search, statusFilter, isNew ? joinedInDays : ''],
    queryFn: () => {
      const p = new URLSearchParams({ page: String(page), limit: '20', status: statusFilter });
      if (search.trim()) p.set('search', search.trim());
      if (isNew && joinedInDays) p.set('joinedInDays', joinedInDays);
      return apiClient.get<PaginatedData<OwnerRow>>(`/admin/owners?${p.toString()}`);
    },
    enabled: section === 'businesses' || isNew,
  });

  const detailQ = useQuery({
    queryKey: ['admin-owner-detail', selectedOrgId],
    queryFn: () => apiClient.get<OwnerDetailResponse>(`/admin/owners/${selectedOrgId}`),
    enabled: Boolean(selectedOrgId),
  });

  const activityQ = useQuery({
    queryKey: ['admin-activity'],
    queryFn: () => apiClient.get<{ items: ActivityRow[] }>('/admin/activity'),
    enabled: section === 'activity',
  });

  const enquiriesQ = useQuery({
    queryKey: ['admin-enquiries', enquiryPage, enquirySearch],
    queryFn: () => {
      const p = new URLSearchParams({ page: String(enquiryPage), limit: '20' });
      if (enquirySearch) p.set('search', enquirySearch);
      return apiClient.get<PaginatedData<EnquiryRow>>(`/admin/partner-inquiries?${p.toString()}`);
    },
    enabled: isNew,
  });
  const [suspending, setSuspending] = useState(false);

  const kpis = overviewQ.data?.kpis;
  const money = moneyQ.data?.platformSummary;

  const statusMutation = useMutation({
    mutationFn: ({ orgId, action }: { orgId: string; action: 'activate' | 'suspend' | 'verify_email' }) =>
      apiClient.patch(`/admin/owners/${orgId}/status`, { action }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin-owners'] });
      qc.invalidateQueries({ queryKey: ['admin-overview'] });
      qc.invalidateQueries({ queryKey: ['admin-owner-detail', selectedOrgId] });
      showToast('success', 'Account updated');
      setSuspending(false);
    },
    onError: (err) => {
      showToast('error', 'The account was not changed', apiErrorMessage(err));
    },
  });

  return (
    <div className="space-y-6">
      {section === 'businesses' && (
        <>
          <PageHeader
            title="Businesses"
            subtitle="Every business on LedgerFlow, its owner, and what it earns. Press one for its details."
          />
          {(overviewQ.isError || moneyQ.isError) && (
            <LoadError
              onRetry={() => {
                void overviewQ.refetch();
                void moneyQ.refetch();
              }}
            />
          )}
          <Totals
            items={[
              {
                label: 'Businesses',
                value: kpis?.totalOrganizations ?? '…',
                note: kpis && `${kpis.totalBusinessOwners} owners, ${kpis.suspendedAccounts} suspended`,
              },
              {
                label: 'New in the last 30 days',
                value: kpis?.signupsLast30Days ?? '…',
                note: kpis && `${kpis.signupsToday} today, ${kpis.signupsLast7Days} in the last 7 days`,
              },
              {
                label: 'Their sales this year',
                value: money ? formatCurrency(money.totalPlatformRevenue) : '…',
                note: 'Before GST, since 1 April',
              },
              {
                label: 'Their profit this year',
                value: money ? formatCurrency(money.totalPlatformNetProfit) : '…',
                note: 'After goods and expenses',
              },
            ]}
          />
          <DataTable
            columns={businessColumns}
            data={ownersQ.data?.items ?? []}
            rowKey={(r) => r.organizationId}
            isLoading={ownersQ.isLoading}
            error={ownersQ.isError ? apiErrorMessage(ownersQ.error) : null}
            search={search}
            onSearchChange={(v) => {
              setSearch(v);
              setPage(1);
            }}
            searchPlaceholder="Search owner, business, GSTIN or city"
            filters={
              <div className="w-52">
                <Select
                  size="sm"
                  searchable={false}
                  aria-label="Account"
                  value={statusFilter}
                  onChange={(e) => {
                    setStatusFilter(e.target.value as typeof statusFilter);
                    setPage(1);
                  }}
                >
                  <option value="all">All accounts</option>
                  <option value="active">Active</option>
                  <option value="suspended">Suspended</option>
                  <option value="pending_verification">Not verified yet</option>
                </Select>
              </div>
            }
            pagination={ownersQ.data?.pagination}
            onPageChange={setPage}
            onRowClick={(r) => setSelectedOrgId(r.organizationId)}
            emptyTitle="No business found"
            emptyMessage="Try another name, or show all accounts."
          />
        </>
      )}

      {section === 'profit-share' && (
        <>
          <PageHeader
            title="Profits"
            subtitle="How much each business earns, and how that is changing."
          />
          <SuperAdminProfitTab />
        </>
      )}

      {isNew && (
        <>
          <PageHeader title="New customers" subtitle="Who joined LedgerFlow, how to reach them, and whether they use it." />
          <DataTable
            columns={newCustomerColumns}
            data={ownersQ.data?.items ?? []}
            rowKey={(r) => r.organizationId}
            isLoading={ownersQ.isLoading}
            error={ownersQ.isError ? apiErrorMessage(ownersQ.error) : null}
            search={search}
            onSearchChange={(v) => {
              setSearch(v);
              setPage(1);
            }}
            searchPlaceholder="Search name, mobile, business or city"
            filters={
              <div className="w-52">
                <Select
                  size="sm"
                  searchable={false}
                  aria-label="Joined"
                  value={joinedInDays}
                  onChange={(e) => {
                    setJoinedInDays(e.target.value);
                    setPage(1);
                  }}
                >
                  <option value="7">Last 7 days</option>
                  <option value="30">Last 30 days</option>
                  <option value="90">Last 90 days</option>
                  <option value="">Since the start</option>
                </Select>
              </div>
            }
            pagination={ownersQ.data?.pagination}
            onPageChange={setPage}
            onRowClick={(r) => setSelectedOrgId(r.organizationId)}
            emptyTitle="Nobody joined in this time"
            emptyMessage="Pick a longer time to see more."
          />

          <h2 className="pt-3 text-lg font-bold">Asked about becoming a partner</h2>
          <DataTable
            columns={enquiryColumns}
            data={enquiriesQ.data?.items ?? []}
            rowKey={(r) => r.id}
            isLoading={enquiriesQ.isLoading}
            error={enquiriesQ.isError ? apiErrorMessage(enquiriesQ.error) : null}
            search={enquirySearch}
            onSearchChange={(v) => {
              setEnquirySearch(v);
              setEnquiryPage(1);
            }}
            searchPlaceholder="Search name, company or city"
            pagination={enquiriesQ.data?.pagination}
            onPageChange={setEnquiryPage}
            emptyTitle="No enquiries yet"
            emptyMessage="What people send with the form on the Partners page shows up here."
          />
        </>
      )}

      {section === 'activity' && (
        <>
          <PageHeader
            title="Activity"
            subtitle="Sign-ups and logins of all businesses, newest first."
            actions={
              overviewQ.data && (
                <Badge variant={overviewQ.data.platformHealth.database === 'connected' ? 'success' : 'danger'}>
                  Database {overviewQ.data.platformHealth.database}
                </Badge>
              )
            }
          />
          <DataTable
            columns={activityColumns}
            data={activityQ.data?.items ?? []}
            rowKey={(r) => `${r.actorEmail}-${r.eventType}-${r.timestamp}`}
            isLoading={activityQ.isLoading}
            error={activityQ.isError ? apiErrorMessage(activityQ.error) : null}
            emptyTitle="Nothing has happened yet"
            emptyMessage="Sign-ups and logins show up here."
          />
        </>
      )}

      <Modal
        open={Boolean(selectedOrgId)}
        onClose={() => setSelectedOrgId(null)}
        title={detailQ.data?.organization.name ?? 'Business'}
        maxWidth="max-w-3xl"
      >
        {detailQ.data ? (
          <div className="space-y-5">
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
              <div>
                <dt className="text-ink-secondary">Owner</dt>
                <dd className="text-base font-semibold text-ink">{detailQ.data.owner.fullName}</dd>
                {detailQ.data.owner.phone && <dd>{formatMobile(detailQ.data.owner.phone)}</dd>}
                {detailQ.data.owner.email.includes('@') && <dd>{detailQ.data.owner.email}</dd>}
                <dd className="text-ink-secondary">
                  Joined {formatDate(detailQ.data.organization.createdAt)}, last login{' '}
                  {detailQ.data.owner.lastLoginAt ? formatDate(detailQ.data.owner.lastLoginAt) : 'never'}
                </dd>
              </div>
              <div>
                <dt className="text-ink-secondary">Business</dt>
                <dd className="text-base font-semibold text-ink">{codeLabel(detailQ.data.organization.businessType)}</dd>
                <dd>{detailQ.data.organization.location || '-'}</dd>
                {detailQ.data.organization.gstin && <dd>GSTIN {detailQ.data.organization.gstin}</dd>}
                <dd>Bills in {detailQ.data.organization.currency}</dd>
              </div>
            </dl>

            <Totals
              items={[
                { label: 'Sales this year', value: formatCurrency(detailQ.data.aggregates.salesThisYear) },
                {
                  label: 'Profit this year',
                  value: formatCurrency(detailQ.data.aggregates.profitThisYear),
                  tone: detailQ.data.aggregates.profitThisYear < 0 ? 'error' : 'success',
                },
                { label: 'Products', value: detailQ.data.aggregates.totalProductsCount },
                { label: 'Bills', value: detailQ.data.aggregates.totalInvoicesCount },
              ]}
            />

            <div className="space-y-2">
              <h3 className="text-base font-semibold text-ink">
                Who can log in ({detailQ.data.staff.length})
              </h3>
              <div className="border border-line rounded-md divide-y divide-line max-h-48 overflow-y-auto">
                {detailQ.data.staff.map((m) => (
                  <div key={m.userId} className="px-3 py-2 flex items-center justify-between gap-3 text-sm">
                    <div>
                      <span className="font-semibold text-ink">{m.fullName}</span>
                      {m.employeeCode && <span className="ml-2 text-ink-muted">({m.employeeCode})</span>}
                      <div className="text-ink-secondary">{m.email}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-ink-secondary">{m.roles.join(', ') || (m.isOwner ? 'Owner' : 'No role')}</span>
                      <Badge variant={m.isActive ? 'success' : 'danger'}>
                        {m.isActive ? 'Active' : 'Switched off'}
                      </Badge>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-line">
              <AdminStatusBadge status={detailQ.data.accountStatus} />
              <div className="flex flex-wrap gap-2">
                {!detailQ.data.owner.emailVerified && (
                  <Button
                    size="sm"
                    variant="secondary"
                    isLoading={statusMutation.isPending}
                    onClick={() =>
                      statusMutation.mutate({
                        orgId: detailQ.data.organization.id,
                        action: 'verify_email',
                      })
                    }
                  >
                    Mark email as verified
                  </Button>
                )}
                {detailQ.data.accountStatus === 'suspended' ? (
                  <Button
                    size="sm"
                    isLoading={statusMutation.isPending}
                    onClick={() =>
                      statusMutation.mutate({
                        orgId: detailQ.data.organization.id,
                        action: 'activate',
                      })
                    }
                  >
                    Restore account
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => setSuspending(true)}
                  >
                    Suspend account
                  </Button>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="py-8 text-center text-sm text-ink-secondary">Loading…</div>
        )}
      </Modal>

      <ConfirmDialog
        open={suspending}
        onClose={() => setSuspending(false)}
        onConfirm={() => selectedOrgId && statusMutation.mutate({ orgId: selectedOrgId, action: 'suspend' })}
        title={`Suspend ${detailQ.data?.organization.name ?? 'this business'}?`}
        message="Its owner and staff can no longer open it. Nothing is deleted, other businesses of the owner stay open, and you can restore it here."
        confirmLabel="Suspend account"
        variant="danger"
        isLoading={statusMutation.isPending}
      />
    </div>
  );
}
