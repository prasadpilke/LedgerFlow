import type { DocumentSignatory } from '../types/api';
import { resolveImageUrl } from '../utils/imageUrl';

/** The Authorized Signatory block of printed and shared documents. */
export function SignatoryBlock({
  signatory,
  businessName,
}: {
  signatory: DocumentSignatory;
  businessName: string;
}) {
  const { label, signatureUrl, stampUrl } = signatory;
  return (
    <div className="ml-auto w-64 text-center break-inside-avoid">
      <p className="text-xs font-medium">For {businessName}</p>
      <div className="h-20 print:h-14 my-1 flex items-center justify-center gap-3">
        {stampUrl && (
          <img
            src={resolveImageUrl(stampUrl)}
            alt="Company stamp"
            className="max-h-20 print:max-h-14 max-w-[45%] object-contain"
          />
        )}
        {signatureUrl && (
          <img
            src={resolveImageUrl(signatureUrl)}
            alt="Signature"
            className="max-h-16 print:max-h-14 max-w-[55%] object-contain"
          />
        )}
      </div>
      <p className="border-t border-current pt-1 text-xs">{label}</p>
    </div>
  );
}
