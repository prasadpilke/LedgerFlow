/** The shapes of what the server sends. */

export interface ApiErrorPayload {
  code: string;
  message: string;
  details?: Record<string, string[]>;
}

export interface ApiResponse<T> {
  success: boolean;
  data: T;
  error?: ApiErrorPayload;
  deduplicated?: boolean;
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface PaginatedData<T> {
  items: T[];
  pagination: PaginationMeta;
}

export interface UserProfile {
  id: string;
  mobileNumber: string | null;
  email: string | null;
  fullName: string;
  emailVerified: boolean;
  avatarInitials?: string | null;
  avatarUrl?: string | null;
  role?: 'USER' | 'SUPER_ADMIN';
}

/** GET and PATCH /auth/profile. The designation belongs to the active business. */
export interface EditableProfile {
  id: string;
  fullName: string;
  mobileNumber: string | null;
  email: string | null;
  /** False for older accounts that still sign in with this email. */
  emailEditable: boolean;
  designation: string | null;
  avatarInitials: string | null;
  avatarUrl: string | null;
}

export interface OrganizationMembershipSummary {
  membershipId: string;
  organizationId: string;
  organizationName: string;
  slug: string;
  businessType?: string;
  city?: string | null;
  gstin?: string | null;
  currency: string;
  timezone: string;
  state: string | null;
  gstRegistered: boolean;
  isOwner: boolean;
  isActive: boolean;
  designation?: string | null;
  /** New bills and stock entries of this person start with this warehouse. */
  assignedWarehouseId?: string | null;
}

export interface AuthMeData {
  user: UserProfile;
  role?: 'USER' | 'SUPER_ADMIN';
  memberships: OrganizationMembershipSummary[];
  activeOrganizationId: string | null;
  roles: string[];
  permissions: string[];
  requiresOnboarding: boolean;
  /** Set when the only business of this person is closed to them. */
  closedAccess?: 'staff_off' | 'business_on_hold' | null;
}

export interface Product {
  id: string;
  name: string;
  sku: string;
  barcode: string | null;
  description: string | null;
  categoryId: string | null;
  categoryName: string | null;
  preferredSupplierId?: string | null;
  preferredSupplierName?: string | null;
  unitId: string;
  unitName: string;
  unitShortName: string;
  /** Set when single pieces of a full unit are sold too, such as PCS out of a BOX of 12. */
  looseUnitId?: string | null;
  looseUnitShortName?: string | null;
  piecesPerUnit?: number | null;
  /** Null means the selling price divided by the pieces. */
  loosePrice?: string | null;
  looseBarcode?: string | null;
  /** Null when the user may not see costs. */
  purchasePrice: string | null;
  sellingPrice: string | null;
  taxRate: string;
  gstType?: string | null;
  isTaxExempt: boolean;
  openingStock: string;
  currentStock: string;
  minStockLevel: string;
  hsnSac?: string | null;
  hasVariants?: boolean;
  /** Sent when the list is limited to one warehouse. */
  variants?: Array<
    Pick<ProductVariant, 'id' | 'variantName' | 'sku' | 'barcode' | 'sellingPrice' | 'currentStock'> & {
      purchasePrice?: string | null;
    }
  >;
  trackBatches?: boolean;
  /** Work such as fitting or delivery, sold without stock. */
  isService?: boolean;
  imageUrl: string | null;
  status: 'active' | 'archived';
  createdAt: string;
  updatedAt: string;
}

/** One product with its variants, and its stock in every warehouse. */
export interface ProductDetail extends Omit<Product, 'variants'> {
  variants?: Array<Omit<ProductVariant, 'variantName' | 'currentStock'> & { name: string }>;
  warehouseStock?: Array<{
    id: string;
    warehouseId: string;
    warehouseName: string;
    warehouseCode: string;
    variantId: string | null;
    variantName: string | null;
    quantity: string;
    inTransitQuantity: string;
    avgCost: string;
  }>;
}

export interface Category {
  id: string;
  name: string;
  description: string | null;
  isActive: boolean;
}

export interface Unit {
  id: string;
  name: string;
  shortName: string;
  isSystem: boolean;
  isActive: boolean;
}

export interface Customer {
  id: string;
  name: string;
  customerType: string;
  phone: string | null;
  email: string | null;
  billingAddress: string | null;
  shippingAddress: string | null;
  gstin: string | null;
  state: string | null;
  pinCode: string | null;
  openingBalance: string;
  creditLimit?: string;
  paymentTerms?: string | null;
  outstandingAmount?: string;
  logoUrl?: string | null;
  notes: string | null;
  status: 'active' | 'archived';
}

export interface Supplier {
  id: string;
  name: string;
  contactPerson: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  gstin: string | null;
  state: string | null;
  pinCode: string | null;
  openingBalance: string;
  creditLimit?: string;
  paymentTerms?: string | null;
  outstandingAmount?: string;
  notes: string | null;
  status: 'active' | 'archived';
}

export interface SalesInvoice {
  id: string;
  customerId: string | null;
  invoiceNumber: string;
  docType?: string;
  currencyCode?: string;
  exchangeRate?: string;
  lutBondNumber?: string | null;
  portCode?: string | null;
  shippingBillNumber?: string | null;
  shippingBillDate?: string | null;
  parentInvoiceId?: string | null;
  convertedInvoiceId?: string | null;
  irn?: string | null;
  ackNumber?: string | null;
  signedQr?: string | null;
  eInvoiceStatus?: string;
  financialYear: string;
  invoiceDate: string;
  dueDate: string | null;
  customerNameSnapshot: string;
  customerPhoneSnapshot: string | null;
  customerGstinSnapshot: string | null;
  customerStateSnapshot: string | null;
  billingAddressSnapshot: string | null;
  placeOfSupply: string | null;
  isInterState: boolean;
  gstApplicable: boolean;
  customerEmailSnapshot?: string | null;
  customerLogoUrl?: string | null;
  showSignature?: boolean;
  signatureUrl?: string | null;
  stampUrl?: string | null;
  ewayBillNumber?: string | null;
  warehouseId?: string | null;
  customerPoNumber?: string | null;
  paymentTerms?: string | null;
  shippingCharges?: string;
  packagingCharges?: string;
  additionalCharges?: string;
  termsAndConditions?: string | null;
  internalRemarks?: string | null;
  status: 'draft' | 'finalized' | 'partially_paid' | 'paid' | 'cancelled' | 'converted' | 'dispatched';
  subtotal: string;
  discountAmount: string;
  taxableAmount: string;
  cgstAmount: string;
  sgstAmount: string;
  igstAmount: string;
  taxAmount: string;
  grandTotal: string;
  paidAmount: string;
  balanceDue: string;
  notes: string | null;
  cancellationReason: string | null;
  createdAt: string;
}

export interface SalesInvoiceItem {
  id: string;
  productId: string;
  variantId?: string | null;
  batchId?: string | null;
  hsnSacSnapshot?: string | null;
  productNameSnapshot: string;
  skuSnapshot: string;
  unitNameSnapshot: string;
  descriptionSnapshot: string | null;
  quantity: string;
  /** More than 1 when the line sells loose pieces: how many make one full unit. */
  piecesPerUnit?: number;
  /** The batches the goods were taken from. */
  batches?: Array<{ batchNumber: string; expiryDate: string | null }>;
  unitPrice: string;
  discountType?: 'percent' | 'amount';
  discountPercent: string;
  discountAmount: string;
  taxRate: string;
  gstType?: string | null;
  isTaxExempt: boolean;
  taxableAmount: string;
  cgstAmount: string;
  sgstAmount: string;
  igstAmount: string;
  taxAmount: string;
  lineTotal: string;
}

export interface Purchase {
  id: string;
  supplierId: string;
  supplierGstinSnapshot?: string | null;
  warehouseId?: string;
  warehouseName?: string | null;
  shippingCharges?: string;
  additionalCharges?: string;
  roundOff?: string;
  purchaseNumber: string;
  supplierInvoiceNumber: string | null;
  supplierNameSnapshot: string;
  purchaseDate: string;
  dueDate: string | null;
  status: 'draft' | 'received' | 'partially_paid' | 'paid' | 'cancelled';
  subtotal: string;
  discountAmount: string;
  taxAmount: string;
  grandTotal: string;
  paidAmount: string;
  balanceDue: string;
  notes: string | null;
  receivedAt: string | null;
  createdAt: string;
}

export interface PaymentRecord {
  id: string;
  paymentNumber: string;
  direction: 'incoming' | 'outgoing';
  partyType: 'customer' | 'supplier';
  customerId: string | null;
  customerName: string | null;
  customerPhone?: string | null;
  supplierId: string | null;
  supplierName: string | null;
  paymentDate: string;
  amount: string;
  paymentMethod: 'cash' | 'upi' | 'card' | 'bank_transfer' | 'cheque' | 'other';
  referenceNumber: string | null;
  notes: string | null;
  createdAt: string;
  bankAccountId: string | null;
  /** The bank or cash account the money is in. */
  accountName?: string | null;
  /** The bills it paid. */
  billNumbers?: string | null;
  billPartyName?: string | null;
  /** The credit or debit note of a refund. */
  noteNumber?: string | null;
}

export interface Warehouse {
  id: string;
  organizationId?: string;
  ownerBusinessName?: string;
  name: string;
  code: string;
  address: string | null;
  contactPerson: string | null;
  contactNumber: string | null;
  isDefault: boolean;
  accessMode?: 'read_write' | 'sell_only' | 'read_only';
  isShared?: boolean;
  isActive: boolean;
  totalUnits?: string;
  totalInTransit?: string;
  totalValuation?: string;
  skuCount?: number;
}

export interface ProductVariant {
  id: string;
  productId: string;
  variantName: string;
  sku: string;
  barcode: string | null;
  attributes: Record<string, string>;
  purchasePrice: string;
  sellingPrice: string | null;
  status: string;
  currentStock?: string;
}

export interface ProductBatch {
  id: string;
  productId: string;
  productName: string;
  sku: string;
  variantId: string | null;
  variantName: string | null;
  unitShortName: string;
  looseUnitShortName: string | null;
  piecesPerUnit: number | null;
  warehouseId: string;
  warehouseName: string;
  batchNumber: string;
  manufacturingDate: string | null;
  expiryDate: string | null;
  costPrice: string;
  quantityReceived: string;
  quantityAvailable: string;
  stockValue: string;
  isExpired: boolean;
}

export interface ExpenseCategory {
  id: string;
  name: string;
  isSystem: boolean;
  isActive: boolean;
}

export interface Expense {
  id: string;
  expenseNumber: string;
  expenseDate: string;
  categoryId: string;
  categoryName: string;
  vendorName: string | null;
  title: string | null;
  amount: string;
  totalAmount: string;
  paymentMethod: string;
  referenceNumber: string | null;
  bankAccountId?: string | null;
  gstAmount?: string;
  vendorGstin?: string | null;
  status: string;
  createdByName: string;
}

export interface ApprovalRequest {
  id: string;
  requestType: string;
  entityType: string;
  entityId: string;
  entityNumber: string | null;
  requestedAction: string;
  requestedByName: string;
  status: 'pending' | 'approved' | 'rejected';
  reason: string | null;
  reviewNotes: string | null;
  createdAt: string;
}


/** What the Authorized Signatory block of a document shows. */
export interface DocumentSignatory {
  label: string;
  signatureUrl: string | null;
  stampUrl: string | null;
}

export interface BusinessImage {
  id: string;
  kind: 'signature' | 'stamp';
  name: string;
  isDefault: boolean;
  createdAt: string;
  url: string;
}
