import { useEffect, useRef, useState } from 'react';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { apiClient, ApiClientError } from '../../services/apiClient';

const RESEND_WAIT_SECONDS = 30;

interface OtpRequestResponse {
  mobileNumber: string;
  expiresInSeconds: number;
  /** Only sent while the server runs with OTP_PROVIDER=mock_onscreen. */
  devOtp?: string;
}

function errorText(err: unknown): string {
  if (err instanceof ApiClientError) {
    return err.isNetworkError
      ? 'We cannot reach LedgerFlow. Check your internet connection and try again.'
      : err.message;
  }
  return 'Something went wrong. Please try again.';
}

/** Mobile number, then OTP. Shared by sign-in and by linking a mobile to an old email account. */
export function MobileOtpForm({
  onVerify,
  submitLabel = 'Continue',
}: {
  onVerify: (mobileNumber: string, otp: string) => Promise<void>;
  submitLabel?: string;
}) {
  const [step, setStep] = useState<'mobile' | 'otp'>('mobile');
  const [mobile, setMobile] = useState('');
  const [otp, setOtp] = useState('');
  const [devOtp, setDevOtp] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [resendIn, setResendIn] = useState(0);
  const otpRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (resendIn <= 0) return undefined;
    const t = window.setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => window.clearTimeout(t);
  }, [resendIn]);

  useEffect(() => {
    if (step === 'otp') otpRef.current?.focus();
  }, [step]);

  const requestOtp = async () => {
    if (!/^[6-9]\d{9}$/.test(mobile)) {
      setError('Enter a valid 10-digit mobile number');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await apiClient.post<OtpRequestResponse>('/auth/request-otp', { mobileNumber: mobile });
      setDevOtp(res.devOtp ?? null);
      setOtp('');
      setStep('otp');
      setResendIn(RESEND_WAIT_SECONDS);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const verify = async () => {
    if (!/^\d{6}$/.test(otp)) {
      setError('Enter the 6-digit OTP');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onVerify(mobile, otp);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void (step === 'mobile' ? requestOtp() : verify());
      }}
    >
      {step === 'mobile' ? (
        <>
          <div>
            <label htmlFor="mobileNumber" className="block text-sm font-medium text-ink mb-1.5">
              Mobile number
            </label>
            <div className="flex">
              <span className="h-11 px-3 inline-flex items-center rounded-l-md border border-r-0 border-line-strong bg-surface-subtle text-sm font-medium text-ink-secondary">
                +91
              </span>
              <input
                id="mobileNumber"
                type="tel"
                inputMode="numeric"
                autoComplete="tel-national"
                autoFocus
                maxLength={10}
                placeholder="98765 43210"
                value={mobile}
                disabled={busy}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? 'otp-form-error' : undefined}
                onChange={(e) => {
                  setMobile(e.target.value.replace(/\D/g, '').slice(0, 10));
                  setError(null);
                }}
                onPaste={(e) => {
                  // Accept pasted numbers such as "+91 98765 43210"
                  e.preventDefault();
                  setMobile(e.clipboardData.getData('text').replace(/\D/g, '').slice(-10));
                  setError(null);
                }}
                className="flex-1 min-w-0 h-11 px-3.5 rounded-r-md border border-line-strong bg-surface text-base text-ink placeholder:text-ink-muted focus:outline-none focus:ring-2 focus:ring-brand/20 focus:border-brand"
              />
            </div>
          </div>
          {error && (
            <p id="otp-form-error" role="alert" className="text-sm text-status-errorText">
              {error}
            </p>
          )}
          <Button type="submit" className="w-full h-11" isLoading={busy}>
            Send OTP
          </Button>
        </>
      ) : (
        <>
          <p className="text-sm text-ink-secondary">
            {devOtp ? 'No SMS is sent yet. This is the OTP for' : 'We sent an OTP to'}{' '}
            <span className="font-semibold text-ink">+91 {mobile}</span>{' '}
            <button
              type="button"
              onClick={() => {
                setStep('mobile');
                setError(null);
                setDevOtp(null);
              }}
              className="font-semibold text-brand hover:underline"
            >
              Change
            </button>
          </p>

          {devOtp && (
            <div
              role="status"
              className="rounded-md border border-status-warningBorder bg-status-warningBg text-status-warningText px-4 py-3 flex items-center justify-between gap-3"
            >
              <div>
                <p className="text-sm font-semibold">Demo OTP</p>
                <p className="text-xl font-bold tracking-[0.2em]">{devOtp}</p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => {
                  setOtp(devOtp);
                  setError(null);
                  otpRef.current?.focus();
                }}
              >
                Fill it in
              </Button>
            </div>
          )}

          <Input
            ref={otpRef}
            label="6-digit OTP"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={otp}
            disabled={busy}
            onChange={(e) => {
              setOtp(e.target.value.replace(/\D/g, ''));
              setError(null);
            }}
            error={error ?? undefined}
            className="h-11 text-center text-lg font-semibold tracking-[0.4em] tabular-nums"
          />

          <Button type="submit" className="w-full h-11" isLoading={busy}>
            {submitLabel}
          </Button>
          <button
            type="button"
            disabled={resendIn > 0 || busy}
            onClick={() => void requestOtp()}
            className="block mx-auto text-sm font-semibold text-brand hover:underline disabled:font-normal disabled:text-ink-muted disabled:no-underline"
          >
            {resendIn > 0 ? `Send again in ${resendIn} seconds` : 'Send the OTP again'}
          </button>
        </>
      )}
    </form>
  );
}
