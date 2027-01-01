import React, { Suspense, lazy } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { PublicLayout } from '../layouts/PublicLayout';
import { SessionExpiredPage } from '../pages/auth/SessionExpiredPage';
import { ForbiddenPage } from '../pages/errors/ForbiddenPage';
import { MaintenancePage } from '../pages/errors/MaintenancePage';
import { NotFoundPage } from '../pages/errors/NotFoundPage';
import { OfflinePage } from '../pages/errors/OfflinePage';
import { ServerErrorPage } from '../pages/errors/ServerErrorPage';
import { ServiceUnavailablePage } from '../pages/errors/ServiceUnavailablePage';
import { UnauthorizedPage } from '../pages/errors/UnauthorizedPage';
import { LoadingLine } from '../components/ui/LoadingLine';
import { trackPageLoading } from '../lib/pageLoading';
import { ProtectedRoute } from './ProtectedRoute';

/** React.lazy for named exports; props stay fully typed. */
function lazyNamed<K extends string, P extends object>(
  loader: () => Promise<Record<K, React.ComponentType<P>>>,
  exportName: K,
) {
  return lazy(async () => ({ default: (await trackPageLoading(loader()))[exportName] }));
}

const AdminLoginPage = lazyNamed(() => import('../pages/auth/AdminLoginPage'), 'AdminLoginPage');
const EmailLoginPage = lazyNamed(() => import('../pages/auth/EmailLoginPage'), 'EmailLoginPage');
const ForgotPasswordPage = lazyNamed(() => import('../pages/auth/ForgotPasswordPage'), 'ForgotPasswordPage');
const LinkMobilePage = lazyNamed(() => import('../pages/auth/LinkMobilePage'), 'LinkMobilePage');
const LoginPage = lazyNamed(() => import('../pages/auth/LoginPage'), 'LoginPage');
const OnboardingPage = lazyNamed(() => import('../pages/auth/OnboardingPage'), 'OnboardingPage');
const ResetPasswordPage = lazyNamed(() => import('../pages/auth/ResetPasswordPage'), 'ResetPasswordPage');
const AppLayout = lazyNamed(() => import('../layouts/AppLayout'), 'AppLayout');

const HomePage = lazyNamed(() => import('../pages/public/HomePage'), 'HomePage');
const FeaturesPage = lazyNamed(() => import('../pages/public/FeaturesPage'), 'FeaturesPage');
const IndustriesPage = lazyNamed(() => import('../pages/public/IndustriesPage'), 'IndustriesPage');
const WhyLedgerFlowPage = lazyNamed(() => import('../pages/public/WhyLedgerFlowPage'), 'WhyLedgerFlowPage');
const PricingPage = lazyNamed(() => import('../pages/public/PricingPage'), 'PricingPage');
const PartnersPage = lazyNamed(() => import('../pages/public/PartnersPage'), 'PartnersPage');
const PrivacyPage = lazyNamed(() => import('../pages/public/LegalPages'), 'PrivacyPage');
const TermsPage = lazyNamed(() => import('../pages/public/LegalPages'), 'TermsPage');
const SharedDocumentPage = lazyNamed(() => import('../pages/public/SharedDocumentPage'), 'SharedDocumentPage');

const StartPage = lazyNamed(() => import('../features/dashboard/StartPage'), 'StartPage');
const ApprovalsPage = lazyNamed(() => import('../features/approvals/ApprovalsPage'), 'ApprovalsPage');
const CustomersPage = lazyNamed(() => import('../features/customers/CustomersPage'), 'CustomersPage');
const CustomerDetailPage = lazyNamed(() => import('../features/customers/CustomerDetailPage'), 'CustomerDetailPage');
const AgeingPage = lazyNamed(() => import('../features/finance/AgeingPage'), 'AgeingPage');
const ExpensesPage = lazyNamed(() => import('../features/finance/ExpensesPage'), 'ExpensesPage');
const BatchesPage = lazyNamed(() => import('../features/inventory/BatchesPage'), 'BatchesPage');
const StockCountsPage = lazyNamed(() => import('../features/inventory/StockCountsPage'), 'StockCountsPage');
const StockHistoryPage = lazyNamed(() => import('../features/inventory/StockHistoryPage'), 'StockHistoryPage');
const StockOverviewPage = lazyNamed(() => import('../features/inventory/StockOverviewPage'), 'StockOverviewPage');
const TransfersPage = lazyNamed(() => import('../features/inventory/TransfersPage'), 'TransfersPage');
const WarehousesPage = lazyNamed(() => import('../features/inventory/WarehousesPage'), 'WarehousesPage');
const NotificationsPage = lazyNamed(() => import('../features/notifications/NotificationsPage'), 'NotificationsPage');
const PaymentsPage = lazyNamed(() => import('../features/payments/PaymentsPage'), 'PaymentsPage');
const CategoriesUnitsPage = lazyNamed(() => import('../features/products/CategoriesUnitsPage'), 'CategoriesUnitsPage');
const ProductDetailPage = lazyNamed(() => import('../features/products/ProductDetailPage'), 'ProductDetailPage');
const ProductsPage = lazyNamed(() => import('../features/products/ProductsPage'), 'ProductsPage');
const GoodsReceiptsPage = lazyNamed(() => import('../features/purchases/GoodsReceiptsPage'), 'GoodsReceiptsPage');
const PurchaseDetailPage = lazyNamed(() => import('../features/purchases/PurchaseDetailPage'), 'PurchaseDetailPage');
const PurchaseEntryPage = lazyNamed(() => import('../features/purchases/PurchaseEntryPage'), 'PurchaseEntryPage');
const PurchaseOrdersPage = lazyNamed(() => import('../features/purchases/PurchaseOrdersPage'), 'PurchaseOrdersPage');
const PurchaseReturnsPage = lazyNamed(() => import('../features/purchases/PurchaseReturnsPage'), 'PurchaseReturnsPage');
const PurchasesListPage = lazyNamed(() => import('../features/purchases/PurchasesListPage'), 'PurchasesListPage');
const ReportsPage = lazyNamed(() => import('../features/reports/ReportsPage'), 'ReportsPage');
const DigitalSignaturePage = lazyNamed(
  () => import('../features/settings/DigitalSignaturePage'),
  'DigitalSignaturePage',
);
const CreateInvoicePage = lazyNamed(() => import('../features/sales/CreateInvoicePage'), 'CreateInvoicePage');
const InvoiceDetailPage = lazyNamed(() => import('../features/sales/InvoiceDetailPage'), 'InvoiceDetailPage');
const InvoicesListPage = lazyNamed(() => import('../features/sales/InvoicesListPage'), 'InvoicesListPage');
const SalesDocPage = lazyNamed(() => import('../features/sales/SalesDocPage'), 'SalesDocPage');
const SalesExtensionsPage = lazyNamed(
  () => import('../features/sales/SalesExtensionsPage'),
  'SalesExtensionsPage',
);
const CustomerPaymentsPage = lazyNamed(
  () => import('../features/sales/CustomerPaymentsPage'),
  'CustomerPaymentsPage',
);
const SupplierPayoutsPage = lazyNamed(
  () => import('../features/purchases/SupplierPayoutsPage'),
  'SupplierPayoutsPage',
);
const EwayDispatchPage = lazyNamed(
  () => import('../features/compliance/EwayDispatchPage'),
  'EwayDispatchPage',
);
const GstCompliancePage = lazyNamed(
  () => import('../features/compliance/GstCompliancePage'),
  'GstCompliancePage',
);
const PartyLedgersPage = lazyNamed(
  () => import('../features/books/BooksWorkspacePages'),
  'PartyLedgersPage',
);
const BankAccountsPage = lazyNamed(
  () => import('../features/books/BooksWorkspacePages'),
  'BankAccountsPage',
);
const AccountDirectoryPage = lazyNamed(
  () => import('../features/books/BooksWorkspacePages'),
  'AccountDirectoryPage',
);
const JournalVouchersPage = lazyNamed(
  () => import('../features/books/BooksWorkspacePages'),
  'JournalVouchersPage',
);
const PeriodLockPage = lazyNamed(
  () => import('../features/books/BooksWorkspacePages'),
  'PeriodLockPage',
);
const FinancialStatementsPage = lazyNamed(
  () => import('../features/reports/FinancialStatementsPage'),
  'FinancialStatementsPage',
);
const DocumentDesignerPage = lazyNamed(
  () => import('../features/settings/UtilitiesPages'),
  'DocumentDesignerPage',
);
const AuthorizedSignatoryPage = lazyNamed(
  () => import('../features/settings/UtilitiesPages'),
  'AuthorizedSignatoryPage',
);
const NumberingSeriesPage = lazyNamed(
  () => import('../features/settings/UtilitiesPages'),
  'NumberingSeriesPage',
);
const ModulePreferencesPage = lazyNamed(
  () => import('../features/settings/UtilitiesPages'),
  'ModulePreferencesPage',
);
const PaymentFollowupsPage = lazyNamed(
  () => import('../features/settings/UtilitiesPages'),
  'PaymentFollowupsPage',
);
const DataCleanupPage = lazyNamed(
  () => import('../features/settings/UtilitiesPages'),
  'DataCleanupPage',
);
const TrashRecoveryPage = lazyNamed(
  () => import('../features/settings/UtilitiesPages'),
  'TrashRecoveryPage',
);
const SuperAdminLayout = lazyNamed(
  () => import('../features/admin/SuperAdminLayout'),
  'SuperAdminLayout',
);
const SuperAdminPage = lazyNamed(
  () => import('../features/admin/SuperAdminPage'),
  'SuperAdminPage',
);
const PriceListsPage = lazyNamed(() => import('../features/sales/PriceListsPage'), 'PriceListsPage');
const QuotationsPage = lazyNamed(() => import('../features/sales/QuotationsPage'), 'QuotationsPage');
const SalesOrdersPage = lazyNamed(() => import('../features/sales/SalesOrdersPage'), 'SalesOrdersPage');
const SalesReturnsPage = lazyNamed(() => import('../features/sales/SalesReturnsPage'), 'SalesReturnsPage');
const ImportWizardPage = lazyNamed(() => import('../features/settings/ImportWizardPage'), 'ImportWizardPage');
const RolesPermissionsPage = lazyNamed(() => import('../features/settings/RolesPermissionsPage'), 'RolesPermissionsPage');
const SettingsPage = lazyNamed(() => import('../features/settings/SettingsPage'), 'SettingsPage');
const StaffFormPage = lazyNamed(() => import('../features/settings/StaffFormPage'), 'StaffFormPage');
const TeamStaffPage = lazyNamed(() => import('../features/settings/TeamStaffPage'), 'TeamStaffPage');
const SupplierDetailPage = lazyNamed(() => import('../features/suppliers/SupplierDetailPage'), 'SupplierDetailPage');
const SuppliersPage = lazyNamed(() => import('../features/suppliers/SuppliersPage'), 'SuppliersPage');

/** Only for the very first page. After that the old page stays until the new one is ready. */
function PageLoader() {
  return (
    <div className="p-8 space-y-4">
      <div className="h-7 w-48 lf-skeleton" />
      <div className="h-64 lf-skeleton" />
    </div>
  );
}

export function AppRouter() {
  return (
    <Suspense fallback={<PageLoader />}>
      <LoadingLine />
      <Routes>
        {/* Public Marketing Website */}
        <Route element={<PublicLayout />}>
          <Route path="/" element={<HomePage />} />
          <Route path="/features" element={<FeaturesPage />} />
          <Route path="/industries" element={<IndustriesPage />} />
          <Route path="/why-ledgerflow" element={<WhyLedgerFlowPage />} />
          <Route path="/pricing" element={<PricingPage />} />
          <Route path="/partners" element={<PartnersPage />} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="/terms" element={<TermsPage />} />
        </Route>

        {/* Authentication Routes */}
        <Route path="/login" element={<LoginPage />} />
        <Route path="/login/email" element={<EmailLoginPage />} />
        {/* Password sign-up was replaced by mobile OTP: old links land on the login page */}
        <Route path="/register" element={<Navigate to="/login" replace />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/verify-email" element={<Navigate to="/login" replace />} />
        <Route path="/session-expired" element={<SessionExpiredPage />} />
        <Route
          path="/link-mobile"
          element={
            <ProtectedRoute allowWithoutOrg>
              <LinkMobilePage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/onboarding"
          element={
            <ProtectedRoute allowWithoutOrg>
              <OnboardingPage />
            </ProtectedRoute>
          }
        />

        {/* Public Shared Document View (Tokenized Read-Only Customer PDF/Print Link) */}
        <Route path="/share/:token" element={<SharedDocumentPage />} />

        {/* Dedicated Error Routes */}
        <Route path="/401" element={<UnauthorizedPage />} />
        <Route path="/403" element={<ForbiddenPage />} />
        <Route path="/404" element={<NotFoundPage />} />
        <Route path="/500" element={<ServerErrorPage />} />
        <Route path="/503" element={<ServiceUnavailablePage />} />
        <Route path="/maintenance" element={<MaintenancePage />} />
        <Route path="/offline" element={<OfflinePage />} />

        {/* Protected Platform Super Admin Console (Strict Bird's-Eye View), with its own login */}
        <Route path="/admin/login" element={<AdminLoginPage />} />
        <Route
          path="admin"
          element={
            <ProtectedRoute requireSuperAdmin allowWithoutOrg>
              <SuperAdminLayout />
            </ProtectedRoute>
          }
        >
          <Route index element={<SuperAdminPage key="admin-businesses" section="businesses" />} />
          <Route path="profit-share" element={<SuperAdminPage key="admin-profit" section="profit-share" />} />
          <Route path="new-customers" element={<SuperAdminPage key="admin-new" section="new-customers" />} />
          <Route path="activity" element={<SuperAdminPage key="admin-activity" section="activity" />} />
        </Route>

        {/* Protected Business Workspace */}
        <Route
          element={
            <ProtectedRoute>
              <AppLayout />
            </ProtectedRoute>
          }
        >
          <Route
            path="dashboard"
            element={
              <ProtectedRoute>
                <StartPage />
              </ProtectedRoute>
            }
          />

          {/* Sales */}
          <Route
            path="sales/new"
            element={
              <ProtectedRoute permission="invoices:create">
                <CreateInvoicePage />
              </ProtectedRoute>
            }
          />
          <Route
            path="sales/invoices"
            element={
              <ProtectedRoute permission={['invoices:view', 'pos:view', 'proforma:view', 'delivery_challans:view']}>
                <InvoicesListPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="sales/invoices/:id/edit"
            element={
              <ProtectedRoute permission={['invoices:edit', 'pos:edit', 'proforma:edit', 'delivery_challans:edit']}>
                <CreateInvoicePage />
              </ProtectedRoute>
            }
          />
          <Route
            path="sales/invoices/:id"
            element={
              <ProtectedRoute permission={['invoices:view', 'pos:view', 'proforma:view', 'delivery_challans:view']}>
                <InvoiceDetailPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="sales/quotations"
            element={
              <ProtectedRoute permission="quotations:view">
                <QuotationsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="sales/orders"
            element={
              <ProtectedRoute permission="sales_orders:view">
                <SalesOrdersPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="sales/returns"
            element={
              <ProtectedRoute permission="credit_notes:view">
                <SalesReturnsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="sales/price-lists"
            element={
              <ProtectedRoute permission="price_lists:view">
                <PriceListsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="sales/pos"
            element={
              <ProtectedRoute permission="pos:view">
                <SalesDocPage key="pos" mode="pos_bill" />
              </ProtectedRoute>
            }
          />
          <Route
            path="sales/proforma"
            element={
              <ProtectedRoute permission="proforma:view">
                <SalesDocPage key="proforma" mode="proforma" />
              </ProtectedRoute>
            }
          />
          <Route
            path="sales/challans"
            element={
              <ProtectedRoute permission="delivery_challans:view">
                <SalesDocPage key="challans" mode="dispatch_challan" />
              </ProtectedRoute>
            }
          />
          <Route
            path="sales/export"
            element={
              <ProtectedRoute permission="invoices:view">
                <SalesDocPage key="export" mode="export" />
              </ProtectedRoute>
            }
          />
          <Route
            path="sales/adjustments"
            element={
              <ProtectedRoute permission="invoices:view">
                <SalesDocPage key="adjustments" mode="sales_adjustment" />
              </ProtectedRoute>
            }
          />
          <Route
            path="sales/auto-billing"
            element={
              <ProtectedRoute permission="recurring_job_work:view">
                <SalesExtensionsPage key="auto-billing" section="auto-billing" />
              </ProtectedRoute>
            }
          />
          <Route
            path="sales/job-work"
            element={
              <ProtectedRoute permission="recurring_job_work:view">
                <SalesExtensionsPage key="job-work" section="job-work" />
              </ProtectedRoute>
            }
          />
          <Route
            path="sales/e-invoice"
            element={
              <ProtectedRoute permission="invoices:view">
                <SalesExtensionsPage key="e-invoice" section="e-invoice" />
              </ProtectedRoute>
            }
          />
          <Route
            path="sales/receipts-refunds"
            element={
              <ProtectedRoute permission="payment_receipts:view">
                <CustomerPaymentsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="payments"
            element={
              <ProtectedRoute permission={['payment_receipts:view', 'payments_made:view']}>
                <PaymentsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="finance/expenses"
            element={
              <ProtectedRoute permission="expenses:view">
                <ExpensesPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="finance/ageing"
            element={
              <ProtectedRoute permission="reports:view">
                <AgeingPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="approvals"
            element={
              <ProtectedRoute permission="approvals:view">
                <ApprovalsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="notifications"
            element={
              <ProtectedRoute>
                <NotificationsPage />
              </ProtectedRoute>
            }
          />

          {/* Purchases */}
          <Route
            path="purchases"
            element={
              <ProtectedRoute permission="purchase_bills:view">
                <PurchasesListPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="purchases/orders"
            element={
              <ProtectedRoute permission="purchase_orders:view">
                <PurchaseOrdersPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="purchases/receipts"
            element={
              <ProtectedRoute permission="goods_receipts:view">
                <GoodsReceiptsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="purchases/returns"
            element={
              <ProtectedRoute permission="debit_notes:view">
                <PurchaseReturnsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="purchases/:id/edit"
            element={
              <ProtectedRoute permission="purchase_bills:edit">
                <PurchaseEntryPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="purchases/new"
            element={
              <ProtectedRoute permission="purchase_bills:create">
                <PurchaseEntryPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="purchases/payouts"
            element={
              <ProtectedRoute permission="payments_made:view">
                <SupplierPayoutsPage key="sup-payouts" initialMode="payouts" />
              </ProtectedRoute>
            }
          />
          <Route
            path="purchases/refunds"
            element={
              <ProtectedRoute permission="payments_made:view">
                <SupplierPayoutsPage key="sup-refunds" initialMode="refunds" />
              </ProtectedRoute>
            }
          />
          <Route
            path="purchases/:id"
            element={
              <ProtectedRoute permission="purchase_bills:view">
                <PurchaseDetailPage />
              </ProtectedRoute>
            }
          />

          {/* Inventory */}
          <Route
            path="inventory/products"
            element={
              <ProtectedRoute permission="products:view">
                <ProductsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="inventory/products/:id"
            element={
              <ProtectedRoute permission="products:view">
                <ProductDetailPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="inventory/categories"
            element={
              <ProtectedRoute permission="products:view">
                <CategoriesUnitsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="inventory/warehouses"
            element={
              <ProtectedRoute permission="warehouses:view">
                <WarehousesPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="inventory/transfers"
            element={
              <ProtectedRoute permission="warehouse_transfers:view">
                <TransfersPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="inventory/batches"
            element={
              <ProtectedRoute permission="stock:view">
                <BatchesPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="inventory/stock-counts"
            element={
              <ProtectedRoute permission="stock_adjustments:view">
                <StockCountsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="inventory/stock"
            element={
              <ProtectedRoute permission="stock:view">
                <StockOverviewPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="inventory/history"
            element={
              <ProtectedRoute permission="stock:view">
                <StockHistoryPage />
              </ProtectedRoute>
            }
          />

          {/* Contacts */}
          <Route
            path="contacts/customers"
            element={
              <ProtectedRoute permission="customers:view">
                <CustomersPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="contacts/customers/:id"
            element={
              <ProtectedRoute permission="customers:view">
                <CustomerDetailPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="contacts/suppliers"
            element={
              <ProtectedRoute permission="vendors:view">
                <SuppliersPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="contacts/suppliers/:id"
            element={
              <ProtectedRoute permission="vendors:view">
                <SupplierDetailPage />
              </ProtectedRoute>
            }
          />

          {/* Compliance & Dispatch + Books & Accounting */}
          <Route
            path="compliance/eway-dispatch"
            element={
              <ProtectedRoute permission={['delivery_challans:view', 'invoices:view']}>
                <EwayDispatchPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="compliance/gst"
            element={
              <ProtectedRoute permission="gst_reports:view">
                <GstCompliancePage />
              </ProtectedRoute>
            }
          />
          <Route
            path="books/ledgers"
            element={
              <ProtectedRoute permission="books:view">
                <PartyLedgersPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="books/bank-accounts"
            element={
              <ProtectedRoute permission="bank_accounts:view">
                <BankAccountsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="books/accounts"
            element={
              <ProtectedRoute permission="books:view">
                <AccountDirectoryPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="books/journals"
            element={
              <ProtectedRoute permission="books:view">
                <JournalVouchersPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="books/period-lock"
            element={
              <ProtectedRoute permission="settings:edit">
                <PeriodLockPage />
              </ProtectedRoute>
            }
          />

          {/* Reports */}
          <Route
            path="reports"
            element={
              <ProtectedRoute permission="reports:view">
                <ReportsPage key="visual" initialTab="visual" />
              </ProtectedRoute>
            }
          />
          <Route
            path="reports/financial-statements"
            element={
              <ProtectedRoute permission="reports:view">
                <FinancialStatementsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="reports/sales"
            element={
              <ProtectedRoute permission="reports:view">
                <ReportsPage key="sales" initialTab="sales" />
              </ProtectedRoute>
            }
          />
          <Route
            path="reports/tax"
            element={
              <ProtectedRoute permission={['reports:view', 'gst_reports:view']}>
                <ReportsPage key="tax-summary" initialTab="tax-summary" />
              </ProtectedRoute>
            }
          />
          <Route
            path="reports/purchases"
            element={
              <ProtectedRoute permission="reports:view">
                <ReportsPage key="purchases" initialTab="purchases" />
              </ProtectedRoute>
            }
          />
          <Route
            path="reports/stock"
            element={
              <ProtectedRoute permission="reports:view">
                <ReportsPage key="stock" initialTab="stock" />
              </ProtectedRoute>
            }
          />
          <Route
            path="reports/payments"
            element={
              <ProtectedRoute permission="reports:view">
                <ReportsPage key="payments" initialTab="payments" />
              </ProtectedRoute>
            }
          />

          {/* Team */}
          <Route
            path="team/staff"
            element={
              <ProtectedRoute permission="staff:view">
                <TeamStaffPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="team/staff/new"
            element={
              <ProtectedRoute permission="staff:create">
                <StaffFormPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="team/staff/:membershipId/edit"
            element={
              <ProtectedRoute permission="staff:edit">
                <StaffFormPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="team/roles"
            element={
              <ProtectedRoute permission="staff:view">
                <RolesPermissionsPage />
              </ProtectedRoute>
            }
          />

          {/* Settings */}
          <Route
            path="settings/profile"
            element={
              <ProtectedRoute permission="settings:view">
                <SettingsPage key="profile" activeTab="profile" />
              </ProtectedRoute>
            }
          />
          <Route
            path="settings/tax"
            element={
              <ProtectedRoute permission="settings:view">
                <SettingsPage key="tax" activeTab="tax" />
              </ProtectedRoute>
            }
          />
          <Route
            path="settings/invoice"
            element={
              <ProtectedRoute permission="settings:view">
                <SettingsPage key="invoice" activeTab="invoice" />
              </ProtectedRoute>
            }
          />
          <Route
            path="settings/import"
            element={
              <ProtectedRoute permission="settings:edit">
                <ImportWizardPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="settings/document-designer"
            element={
              <ProtectedRoute permission="settings:edit">
                <DocumentDesignerPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="digital-signature"
            element={
              <ProtectedRoute permission="settings:view">
                <DigitalSignaturePage />
              </ProtectedRoute>
            }
          />
          <Route
            path="settings/signatory"
            element={
              <ProtectedRoute permission="settings:edit">
                <AuthorizedSignatoryPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="settings/numbering"
            element={
              <ProtectedRoute permission="settings:edit">
                <NumberingSeriesPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="settings/modules"
            element={
              <ProtectedRoute permission="settings:edit">
                <ModulePreferencesPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="settings/followups"
            element={
              <ProtectedRoute permission="payment_receipts:view">
                <PaymentFollowupsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="settings/cleanup"
            element={
              <ProtectedRoute permission="settings:edit">
                <DataCleanupPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="settings/trash"
            element={
              <ProtectedRoute permission="settings:edit">
                <TrashRecoveryPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="settings/preferences"
            element={
              <ProtectedRoute permission="settings:view">
                <SettingsPage key="preferences" activeTab="preferences" />
              </ProtectedRoute>
            }
          />
        </Route>

        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </Suspense>
  );
}
