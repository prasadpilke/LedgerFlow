import type { organizations, salesInvoiceItems, salesInvoices } from '../../database/schema.js';
import { BadRequestError } from '../../utils/errors.js';
import { GSTIN_REGEX, gstStateCode } from '../../utils/gst.js';
import { dec } from '../../utils/money.js';

/** Unit codes accepted by the e-way bill portal. Anything else is reported as OTH. */
const UNIT_CODES: Record<string, string> = {
  PC: 'PCS', PCS: 'PCS', PIECE: 'PCS', PIECES: 'PCS', NO: 'NOS', NOS: 'NOS', UNIT: 'UNT', UNITS: 'UNT',
  BOX: 'BOX', PKT: 'PAC', PACKET: 'PAC', PACK: 'PAC', SET: 'SET', PAIR: 'PRS', DOZ: 'DOZ', DOZEN: 'DOZ',
  BAG: 'BAG', BOTTLE: 'BTL', ROLL: 'ROL', CARTON: 'CTN', L: 'LTR', LTR: 'LTR', LITRE: 'LTR', LITER: 'LTR',
  LITERS: 'LTR', ML: 'MLT', KG: 'KGS', G: 'GMS', GM: 'GMS', GRAM: 'GMS', MT: 'MTS', TON: 'TON', M: 'MTR',
  MTR: 'MTR', METER: 'MTR', METERS: 'MTR', CM: 'CMS', FT: 'FTS', SQFT: 'SQF', SQM: 'SQM',
};

/** The code both government portals use for a unit. */
export const portalUnit = (unit: string): string => UNIT_CODES[unit.trim().toUpperCase()] ?? 'OTH';

const TRANSPORT_MODES = { road: '1', rail: '2', air: '3', ship: '4' } as const;

/** Regular and BH-series plates, plus temporary, defence, Bhutan and Nepal registrations. */
const VEHICLE_REGEX =
  /^([A-Z]{2}\d{1,2}[A-Z]{0,3}\d{4}|\d{2}BH\d{4}[A-Z]{1,2}|(TR|DF|BP|NP)[A-Z0-9]{5,13})$/;
const TRANSPORTER_ID_REGEX = /^[0-9A-Z]{15}$/;
const PINCODE_REGEX = /^[1-9]\d{5}$/;
const HSN_REGEX = /^(\d{4}|\d{6}|\d{8})$/;

export interface EwayTransportInput {
  transporterName?: string;
  transporterId?: string;
  vehicleNumber?: string;
  distanceKm: number;
  transportMode: keyof typeof TRANSPORT_MODES;
  /** Delivery address details. The saved address of the buyer is used when left out. */
  toPincode?: string;
  toState?: string;
}

const compact = (value: string | undefined) => (value ?? '').toUpperCase().replace(/[\s-]/g, '');

/**
 * Builds the bulk-upload file of the e-way bill portal (format 1.0.0421). Throws one error that
 * lists everything still missing, because the portal rejects placeholder values.
 */
export function buildEwayPayload(
  org: typeof organizations.$inferSelect,
  invoice: typeof salesInvoices.$inferSelect,
  items: Array<typeof salesInvoiceItems.$inferSelect>,
  buyerPincode: string | null,
  input: EwayTransportInput,
) {
  const vehicleNo = compact(input.vehicleNumber);
  const transporterId = compact(input.transporterId);
  const fromPincode = org.pinCode?.trim() ?? '';
  const toPincode = (input.toPincode || buyerPincode || '').trim();
  const fromStateCode = gstStateCode({ gstin: org.gstin, state: org.state });
  const billingStateCode = gstStateCode({
    gstin: invoice.customerGstinSnapshot,
    state: invoice.customerStateSnapshot || invoice.placeOfSupply,
  });
  const deliveryStateCode = input.toState ? gstStateCode({ state: input.toState }) : billingStateCode;

  const problems: string[] = [];
  if (!org.gstin || !GSTIN_REGEX.test(org.gstin)) {
    problems.push('add your business GSTIN in Settings');
  }
  if (!PINCODE_REGEX.test(fromPincode)) {
    problems.push('add a valid 6-digit pincode to your business address in Settings');
  }
  if (!fromStateCode) problems.push('add the state to your business address in Settings');
  if (!PINCODE_REGEX.test(toPincode)) problems.push('enter a valid 6-digit delivery pincode');
  if (!deliveryStateCode) problems.push('select the delivery state');
  if (!vehicleNo && !transporterId) {
    problems.push('enter a vehicle number or a 15-character transporter ID');
  }
  if (vehicleNo && !VEHICLE_REGEX.test(vehicleNo)) {
    problems.push(`"${vehicleNo}" is not a valid vehicle number (example: MH12AB1234)`);
  }
  if (transporterId && !TRANSPORTER_ID_REGEX.test(transporterId)) {
    problems.push('the transporter ID must have 15 letters and digits');
  }
  if (vehicleNo && input.transportMode !== 'road') {
    problems.push('a vehicle number can only be used for road transport');
  }
  const withoutHsn = items.filter((item) => !HSN_REGEX.test(item.hsnSacSnapshot?.trim() ?? ''));
  if (withoutHsn.length > 0) {
    const names = Array.from(new Set(withoutHsn.map((item) => item.productNameSnapshot)));
    problems.push(`add a 4, 6 or 8 digit HSN code for ${names.join(', ')}`);
  }
  if (problems.length > 0) {
    throw new BadRequestError(`E-way bill is not ready: ${problems.join('; ')}.`);
  }

  const itemList = items.map((item, index) => ({
    itemNo: index + 1,
    productName: item.productNameSnapshot,
    productDesc: item.descriptionSnapshot || item.productNameSnapshot,
    hsnCode: Number(item.hsnSacSnapshot),
    quantity: Number(item.quantity),
    qtyUnit: portalUnit(item.unitNameSnapshot),
    taxableAmount: Number(item.taxableAmount),
    cgstRate: Number(item.cgstRate),
    sgstRate: Number(item.sgstRate),
    igstRate: Number(item.igstRate),
    cessRate: 0,
    cessNonAdvol: 0,
  }));
  const mainItem = itemList.reduce((a, b) => (b.taxableAmount > a.taxableAmount ? b : a));
  const isChallan = invoice.docType === 'dispatch_challan';

  return {
    version: '1.0.0421',
    billLists: [
      {
        userGstin: org.gstin!,
        supplyType: 'O',
        subSupplyType: isChallan ? '5' : invoice.docType === 'export_tax' ? '3' : '1',
        subSupplyDesc: '',
        docType: isChallan ? 'CHL' : 'INV',
        docNo: invoice.invoiceNumber,
        docDate: invoice.invoiceDate.split('-').reverse().join('/'),
        // 1 = regular, 2 = billed to one state and shipped to another
        transType: billingStateCode && billingStateCode !== deliveryStateCode ? 2 : 1,
        fromGstin: org.gstin!,
        fromTrdName: org.name,
        fromAddr1: org.addressLine1 ?? '',
        fromAddr2: org.addressLine2 ?? '',
        fromPlace: org.city ?? '',
        fromPincode: Number(fromPincode),
        fromStateCode: fromStateCode!,
        actualFromStateCode: fromStateCode!,
        toGstin: invoice.customerGstinSnapshot || 'URP',
        toTrdName: invoice.customerNameSnapshot,
        toAddr1: invoice.shippingAddressSnapshot || invoice.billingAddressSnapshot || '',
        toAddr2: '',
        toPlace: input.toState || invoice.placeOfSupply || '',
        toPincode: Number(toPincode),
        toStateCode: billingStateCode ?? deliveryStateCode!,
        actualToStateCode: deliveryStateCode!,
        totalValue: Number(invoice.taxableAmount),
        cgstValue: Number(invoice.cgstAmount),
        sgstValue: Number(invoice.sgstAmount),
        igstValue: Number(invoice.igstAmount),
        cessValue: 0,
        TotNonAdvolVal: 0,
        // Charges and discounts given on the whole bill
        OthValue: Number(
          dec(invoice.grandTotal).minus(invoice.taxableAmount).minus(invoice.taxAmount).toFixed(2),
        ),
        totInvValue: Number(invoice.grandTotal),
        // Without a vehicle only Part A is filled; the transporter completes Part B.
        transMode: vehicleNo ? TRANSPORT_MODES[input.transportMode] : '',
        transDistance: input.distanceKm,
        transporterName: input.transporterName ?? '',
        transporterId,
        transDocNo: '',
        transDocDate: '',
        vehicleNo,
        vehicleType: vehicleNo ? 'R' : '',
        mainHsnCode: mainItem.hsnCode,
        itemList,
      },
    ],
  };
}
