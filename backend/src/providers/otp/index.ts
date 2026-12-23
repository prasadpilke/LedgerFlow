import { env } from '../../config/env.js';
import type { OtpProvider } from '../interfaces.js';
import { MockOnscreenOtpProvider } from './mockOnscreenOtpProvider.js';

/**
 * To go live with MSG91, Fast2SMS or Twilio: implement OtpProvider in one new file here, add it to
 * this map and to the OTP_PROVIDER enum in config/env.ts.
 */
const OTP_PROVIDERS: Record<typeof env.OTP_PROVIDER, () => OtpProvider> = {
  mock_onscreen: () => new MockOnscreenOtpProvider(),
};

export function createOtpProvider(): OtpProvider {
  return OTP_PROVIDERS[env.OTP_PROVIDER]();
}
