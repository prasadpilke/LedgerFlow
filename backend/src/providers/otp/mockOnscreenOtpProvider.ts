import type { OtpDelivery, OtpProvider } from '../interfaces.js';

/**
 * Demo provider: sends nothing and hands the OTP back to the browser so it can be shown on screen.
 * Anyone who knows a mobile number can therefore sign in as it. Not a security control.
 */
export class MockOnscreenOtpProvider implements OtpProvider {
  readonly providerName = 'mock_onscreen';

  async sendOtp(_mobileNumber: string, otp: string): Promise<OtpDelivery> {
    return { devOtp: otp };
  }
}
