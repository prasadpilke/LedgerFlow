import { describe, expect, it } from 'vitest';
import { calculateGstLine, canChargeGst, gstStateCode } from '../utils/gst.js';
import { quantityProblem } from '../utils/unitPrecision.js';
import { validateAndSanitizeImage } from '../utils/imageValidation.js';
import { getFinancialYear } from '../utils/money.js';

describe('GST & Decimal Financial Calculations', () => {
  it('computes intra-state CGST + SGST exclusive tax cleanly', () => {
    const res = calculateGstLine({
      quantity: 2,
      unitPrice: 100,
      discountPercent: 10,
      taxRate: 18,
      isTaxExempt: false,
      gstApplicable: true,
      isInterState: false,
    });

    expect(res.grossAmount).toBe('200.00');
    expect(res.discountAmount).toBe('20.00');
    expect(res.taxableAmount).toBe('180.00');
    expect(res.cgstAmount).toBe('16.20');
    expect(res.sgstAmount).toBe('16.20');
    expect(res.igstAmount).toBe('0.00');
    expect(res.taxAmount).toBe('32.40');
    expect(res.lineTotal).toBe('212.40');
  });

  it('computes inter-state IGST exclusive tax cleanly', () => {
    const res = calculateGstLine({
      quantity: 1,
      unitPrice: 1000,
      discountPercent: 0,
      taxRate: 18,
      isTaxExempt: false,
      gstApplicable: true,
      isInterState: true,
    });

    expect(res.taxableAmount).toBe('1000.00');
    expect(res.cgstAmount).toBe('0.00');
    expect(res.sgstAmount).toBe('0.00');
    expect(res.igstAmount).toBe('180.00');
    expect(res.lineTotal).toBe('1180.00');
  });

  it('uses an exact rupee discount instead of the percentage', () => {
    const res = calculateGstLine({
      quantity: 3,
      unitPrice: 33.33,
      discountPercent: 0,
      discountAmount: 9.99,
      taxRate: 0.25,
      isTaxExempt: false,
      gstApplicable: true,
      isInterState: false,
    });
    expect(res.discountAmount).toBe('9.99');
    expect(res.taxableAmount).toBe('90.00');
    expect(res.taxAmount).toBe('0.23');
    expect(res.lineTotal).toBe('90.23');
  });

  it('returns zero tax for tax-exempt items or non-GST businesses', () => {
    const res = calculateGstLine({
      quantity: 3,
      unitPrice: 50,
      discountPercent: 0,
      taxRate: 18,
      isTaxExempt: true,
      gstApplicable: true,
      isInterState: false,
    });
    expect(res.taxAmount).toBe('0.00');
    expect(res.lineTotal).toBe('150.00');
  });

  it('calculates Indian financial year labels accurately', () => {
    expect(getFinancialYear('2026-04-01', 4)).toBe('2026-27');
    expect(getFinancialYear('2027-03-31', 4)).toBe('2026-27');
    expect(getFinancialYear('2026-01-15', 4)).toBe('2025-26');
  });
});

describe('Quantity and GST rules', () => {
  it('allows only whole numbers for counted units and 3 decimals for measured ones', () => {
    for (const unit of ['PCS', 'nos', 'BOX', 'DOZ', 'Carton']) {
      expect(quantityProblem(1.5, unit)).toMatch(/whole number/);
      expect(quantityProblem(2, unit)).toBeNull();
    }
    for (const unit of ['KG', 'LTR', 'MTR', 'sqft']) {
      expect(quantityProblem(1.125, unit)).toBeNull();
      expect(quantityProblem(1.1255, unit)).toMatch(/3 decimal/);
    }
    expect(quantityProblem(0, 'PCS')).toMatch(/greater than zero/);
    expect(quantityProblem(0, 'PCS', { allowZero: true })).toBeNull();
    expect(quantityProblem(-1, 'KG', { allowZero: true })).toMatch(/negative/);
  });

  it('charges GST only with a GSTIN and knows state codes', () => {
    expect(canChargeGst({ gstRegistered: true, gstin: null })).toBe(false);
    expect(canChargeGst({ gstRegistered: true, gstin: '29ABCDE1234F1Z5' })).toBe(true);
    expect(gstStateCode({ gstin: '29ABCDE1234F1Z5' })).toBe(29);
    expect(gstStateCode({ state: 'maharashtra' })).toBe(27);
    expect(gstStateCode({ state: 'Atlantis' })).toBeNull();
  });
});

describe('Image Upload Security Validation', () => {
  it('rejects non-image executable payloads', () => {
    const exeBuffer = Buffer.from('MZ\x90\x00This is an executable');
    expect(() => validateAndSanitizeImage(exeBuffer)).toThrow(/JPEG and PNG/);
  });

  it('strips EXIF APP1 metadata from JPEG buffers and assigns UUID filename', () => {
    // SOI + APP1(length 8, payload "EXIF") + SOS + data + EOI
    const soi = Buffer.from([0xff, 0xd8]);
    const app1 = Buffer.from([0xff, 0xe1, 0x00, 0x06, 0x45, 0x58, 0x49, 0x46]);
    const sosAndImage = Buffer.from([0xff, 0xda, 0x00, 0x04, 0x11, 0x22, 0xff, 0xd9]);
    const raw = Buffer.concat([soi, app1, sosAndImage]);

    const result = validateAndSanitizeImage(raw);
    expect(result.mimeType).toBe('image/jpeg');
    expect(result.filename).toMatch(/^[0-9a-f-]{36}\.jpg$/);
    expect(result.buffer.includes(Buffer.from('EXIF'))).toBe(false);
  });
});
