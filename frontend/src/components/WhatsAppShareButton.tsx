import { MessageCircle } from 'lucide-react';
import { useState } from 'react';
import { useAuth } from '../providers/AuthProvider';
import { useToast } from '../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../services/apiClient';
import {
  buildWhatsAppDesktopAppUrl,
  buildWhatsAppDocumentMessage,
  buildWhatsAppShareUrl,
  buildWhatsAppWebUrl,
  DEFAULT_DOC_LABELS,
  isMobileDevice,
  isValidWhatsAppPhone,
  type DesktopWhatsAppTarget,
  type ShareDocumentType,
} from '../utils/whatsapp';
import { Button } from './ui/Button';
import { Input } from './ui/Input';
import { Modal } from './ui/Modal';
import { Choice } from './ui/Tabs';

const DESKTOP_MODE_STORAGE_KEY = 'ledgerflow_whatsapp_desktop_mode';

function getStoredDesktopMode(): DesktopWhatsAppTarget {
  try {
    const val = localStorage.getItem(DESKTOP_MODE_STORAGE_KEY);
    return val === 'app' ? 'app' : 'web';
  } catch {
    return 'web';
  }
}

export interface WhatsAppShareButtonProps {
  documentType: ShareDocumentType;
  documentId: string;
  documentNumber: string;
  documentLabel?: string;
  customerName?: string | null;
  customerPhone?: string | null;
  totalAmount: number | string;
  balanceDue?: number | string | null;
  businessName?: string | null;
  currency?: string;
  size?: 'sm' | 'md';
  variant?: 'primary' | 'secondary' | 'ghost';
  /** Only the word, for a row of a list. */
  compact?: boolean;
  getPdfFile?: () => Promise<File | null>;
}

/** Makes a share link for a document and opens WhatsApp with a ready message. */
export function WhatsAppShareButton({
  documentType,
  documentId,
  documentNumber,
  documentLabel,
  customerName,
  customerPhone,
  totalAmount,
  balanceDue,
  businessName,
  currency,
  size = 'sm',
  variant = 'secondary',
  compact = false,
  getPdfFile,
}: WhatsAppShareButtonProps) {
  const { activeOrg } = useAuth();
  const { showToast } = useToast();

  const [loading, setLoading] = useState(false);
  const [phoneModalOpen, setPhoneModalOpen] = useState(false);
  const [manualPhone, setManualPhone] = useState(customerPhone ?? '');
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [desktopTarget, setDesktopTarget] = useState<DesktopWhatsAppTarget>(getStoredDesktopMode);
  const [readyShare, setReadyShare] = useState<{
    shareUrl: string;
    message: string;
    phone: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  const resolvedBusinessName = businessName || activeOrg?.organizationName || 'LedgerFlow Business';
  const resolvedCurrency = currency || activeOrg?.currency || 'INR';
  const resolvedLabel = documentLabel || DEFAULT_DOC_LABELS[documentType];
  const action = `Send ${resolvedLabel.toLowerCase()} ${documentNumber} on WhatsApp`;

  const generateAndLaunch = async (targetPhone: string, modeOverride?: DesktopWhatsAppTarget) => {
    const mode = modeOverride ?? desktopTarget;
    setLoading(true);
    try {
      const res = await apiClient.post<{ token: string; shareUrl: string; expiresAt: string }>(
        '/documents/share-link',
        { documentType, documentId },
      );

      const message = buildWhatsAppDocumentMessage({
        customerName,
        documentLabel: resolvedLabel,
        documentNumber,
        businessName: resolvedBusinessName,
        totalAmount,
        balanceDue,
        currency: resolvedCurrency,
        shareUrl: res.shareUrl,
      });

      if (
        getPdfFile &&
        isMobileDevice() &&
        typeof navigator !== 'undefined' &&
        typeof navigator.share === 'function'
      ) {
        try {
          const pdfFile = await getPdfFile();
          if (pdfFile && navigator.canShare?.({ files: [pdfFile] })) {
            await navigator.share({
              title: `${resolvedLabel} ${documentNumber}`,
              text: message,
              files: [pdfFile],
            });
            setPhoneModalOpen(false);
            return;
          }
        } catch {
          // Fall back smoothly to direct wa.me deep link if user cancels or OS denies file share
        }
      }

      const waUrl = buildWhatsAppShareUrl(targetPhone, message, mode);
      // Asking for "noopener" here would hide whether the tab opened, so the link back is cut afterwards.
      const popup = window.open(waUrl, '_blank');
      if (popup) popup.opener = null;

      setPhoneModalOpen(false);
      if (!popup) {
        setReadyShare({ shareUrl: res.shareUrl, message, phone: targetPhone });
        showToast('info', 'Your browser stopped the new tab', 'Open WhatsApp from the box on screen.');
      } else {
        showToast('success', 'WhatsApp is open. Press send there.');
      }
    } catch (err) {
      showToast('error', 'The link could not be made', apiErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const handleTriggerClick = async () => {
    if (!isValidWhatsAppPhone(customerPhone)) {
      setManualPhone(customerPhone ?? '');
      setPhoneError(null);
      setPhoneModalOpen(true);
      return;
    }
    await generateAndLaunch(customerPhone!);
  };

  const handleModeChange = (nextMode: DesktopWhatsAppTarget) => {
    setDesktopTarget(nextMode);
    try {
      localStorage.setItem(DESKTOP_MODE_STORAGE_KEY, nextMode);
    } catch {
      // Ignore storage quota errors
    }
  };

  const handleCopyLink = async () => {
    if (!readyShare) return;
    try {
      await navigator.clipboard.writeText(readyShare.shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      showToast('error', 'The link could not be copied');
    }
  };

  const mobile = isMobileDevice();

  return (
    <>
      <Button
        type="button"
        size={size}
        variant={variant}
        isLoading={loading}
        onClick={handleTriggerClick}
        title={action}
        aria-label={action}
      >
        {!compact && <MessageCircle className="h-4 w-4 shrink-0" strokeWidth={1.75} />}
        WhatsApp
      </Button>

      {/* Asked only when no usable number is saved */}
      <Modal
        open={phoneModalOpen}
        onClose={() => setPhoneModalOpen(false)}
        title={action}
        maxWidth="max-w-md"
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!isValidWhatsAppPhone(manualPhone)) {
              setPhoneError('Enter a 10-digit mobile number');
              return;
            }
            setPhoneError(null);
            generateAndLaunch(manualPhone);
          }}
        >
          <p className="text-sm text-ink-secondary">
            There is no mobile number saved for {customerName || 'this customer'}.
          </p>

          <Input
            label="WhatsApp number"
            type="tel"
            required
            placeholder="9876543210"
            value={manualPhone}
            onChange={(e) => {
              setManualPhone(e.target.value);
              if (phoneError) setPhoneError(null);
            }}
            error={phoneError ?? undefined}
          />

          {!mobile && (
            <div>
              <p className="text-sm font-medium text-ink mb-1">Open it in</p>
              <Choice
                label="Open it in"
                value={desktopTarget}
                onChange={handleModeChange}
                options={[
                  { id: 'web', label: 'WhatsApp Web' },
                  { id: 'app', label: 'WhatsApp app' },
                ]}
              />
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-line">
            <Button type="button" variant="secondary" onClick={() => setPhoneModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" isLoading={loading}>
              Send on WhatsApp
            </Button>
          </div>
        </form>
      </Modal>

      {/* Shown when the browser stops the new tab */}
      <Modal
        open={Boolean(readyShare)}
        onClose={() => setReadyShare(null)}
        title={`${documentNumber} is ready to send`}
        maxWidth="max-w-md"
      >
        {readyShare && (
          <div className="space-y-4">
            <p className="text-sm text-ink-secondary">
              Your browser stopped the new tab. Open WhatsApp here, or copy the link and send it yourself.
            </p>

            <div className="p-3 rounded-md border border-line bg-surface-subtle flex items-center justify-between gap-2">
              <span className="text-sm text-ink truncate">{readyShare.shareUrl}</span>
              <Button type="button" size="sm" variant="secondary" onClick={handleCopyLink}>
                {copied ? 'Copied' : 'Copy link'}
              </Button>
            </div>

            <div className="flex flex-wrap gap-2">
              <a
                href={buildWhatsAppWebUrl(readyShare.phone, readyShare.message)}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 inline-flex items-center justify-center h-11 px-4 rounded-md bg-accent text-accent-on text-sm font-bold hover:bg-accent-hover"
              >
                Open WhatsApp Web
              </a>
              <a
                href={buildWhatsAppDesktopAppUrl(readyShare.phone, readyShare.message)}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 inline-flex items-center justify-center h-11 px-4 rounded-md border border-line-strong bg-surface text-sm font-semibold text-ink hover:border-brand hover:text-brand"
              >
                Open WhatsApp app
              </a>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
