import { Upload } from 'lucide-react';
import { useState } from 'react';
import { IMAGE_ACCEPT, useBusinessImages } from '../hooks/useBusinessImages';
import type { BusinessImage } from '../types/api';
import { resolveImageUrl } from '../utils/imageUrl';
import { Select } from './ui/Select';
import { ToggleSwitch } from './ui/ToggleSwitch';

export interface SavedSignature {
  showSignature: boolean;
  signatureUrl: string | null;
  stampUrl: string | null;
}

/**
 * Signature & Stamp of one document. Until the user changes something it follows the saved
 * defaults of the business: on when there is a default image, off otherwise. A document that is
 * being edited starts from its own `initial` signature.
 */
export function useDocumentSignature(initial: SavedSignature | null = null) {
  const { images, autoPlace } = useBusinessImages();
  const [edited, setEdited] = useState(initial);

  const defaultUrl = (kind: BusinessImage['kind']) =>
    images.find((i) => i.kind === kind && i.isDefault)?.url ?? null;
  const defaults: SavedSignature = {
    signatureUrl: defaultUrl('signature'),
    stampUrl: defaultUrl('stamp'),
    showSignature: autoPlace && images.some((i) => i.isDefault),
  };
  const value = edited ?? defaults;

  return {
    value,
    setValue: setEdited,
    toggle: (showSignature: boolean) =>
      setEdited({
        showSignature,
        signatureUrl: value.signatureUrl ?? (value.stampUrl ? null : defaults.signatureUrl),
        stampUrl: value.stampUrl ?? (value.signatureUrl ? null : defaults.stampUrl),
      }),
    /** What is sent with the document. */
    payload: value.showSignature
      ? value
      : { showSignature: false, signatureUrl: null, stampUrl: null },
  };
}

export function SignatureSection({
  signature,
}: {
  signature: ReturnType<typeof useDocumentSignature>;
}) {
  const { images, uploadMutation } = useBusinessImages();
  const { value, setValue, toggle } = signature;

  const picker = (kind: BusinessImage['kind'], label: string) => {
    const field = kind === 'stamp' ? 'stampUrl' : 'signatureUrl';
    const selected = value[field];
    const saved = images.filter((i) => i.kind === kind);
    return (
      <div className="space-y-2">
        <Select
          label={label}
          searchable={false}
          value={selected ?? ''}
          onChange={(e) => setValue({ ...value, [field]: e.target.value || null })}
        >
          <option value="">None</option>
          {saved.map((i) => (
            <option key={i.id} value={i.url}>
              {i.name}
              {i.isDefault ? ' (Default)' : ''}
            </option>
          ))}
          {selected && !saved.some((i) => i.url === selected) && (
            <option value={selected}>Saved on this document</option>
          )}
        </Select>
        <div className="flex items-center gap-3">
          <div className="h-16 w-32 shrink-0 flex items-center justify-center rounded-md border border-line bg-white p-1">
            {selected ? (
              <img
                src={resolveImageUrl(selected)}
                alt={`${label} preview`}
                className="max-h-full max-w-full object-contain"
              />
            ) : (
              <span className="text-[11px] text-slate-500">No image</span>
            )}
          </div>
          <label className="inline-flex items-center gap-1.5 text-xs font-medium text-brand cursor-pointer hover:underline">
            <Upload className="h-3.5 w-3.5" />
            Upload {label.toLowerCase()}
            <input
              type="file"
              accept={IMAGE_ACCEPT}
              aria-label={`Upload ${label.toLowerCase()}`}
              className="sr-only"
              disabled={uploadMutation.isPending}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                uploadMutation.mutate(
                  { kind, file, name: file.name },
                  { onSuccess: (image) => setValue({ ...value, [field]: image.url }) },
                );
              }}
            />
          </label>
        </div>
      </div>
    );
  };

  return (
    <section className="p-4 bg-surface-bg border border-line rounded-md space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-ink-secondary">
            Signature &amp; Stamp
          </p>
          <p className="text-xs text-ink-secondary mt-0.5">
            Printed in the Authorized Signatory block of the bill, PDF and shared link.
          </p>
        </div>
        <ToggleSwitch checked={value.showSignature} onChange={toggle} label="Signature & Stamp" />
      </div>
      {value.showSignature && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {picker('signature', 'Signature')}
          {picker('stamp', 'Company Stamp')}
        </div>
      )}
    </section>
  );
}
