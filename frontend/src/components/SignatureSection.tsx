/** Picks the signature or stamp for a document, or uploads a new one. */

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
 * Signature and stamp of one document. Until the user changes something it follows the saved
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
              {i.isDefault ? ' (usual one)' : ''}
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
              <span className="text-xs text-slate-500">No image</span>
            )}
          </div>
          <label className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand cursor-pointer hover:underline underline-offset-4">
            <Upload className="h-4 w-4" strokeWidth={1.75} />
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
    <section className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-ink">Signature and stamp</h3>
          <p className="text-sm text-ink-secondary">Printed at the foot of the paper and on the shared link.</p>
        </div>
        <ToggleSwitch checked={value.showSignature} onChange={toggle} label="Signature and stamp" />
      </div>
      {value.showSignature && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {picker('signature', 'Signature')}
          {picker('stamp', 'Company stamp')}
        </div>
      )}
    </section>
  );
}
