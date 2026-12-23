import { useState, type ElementType } from 'react';

/** Unsplash photo in a frame the caller sizes, so nothing jumps while it loads. Falls back to an icon. */
export function Photo({
  id,
  alt,
  sizes,
  fallbackIcon: Icon,
  className = '',
}: {
  id: string;
  alt: string;
  sizes: string;
  fallbackIcon: ElementType;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  const src = (width: number) => `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&q=70&w=${width}`;

  return (
    <div className={`overflow-hidden bg-surface-subtle ${className}`}>
      {failed ? (
        <div role="img" aria-label={alt} className="flex h-full w-full items-center justify-center text-ink-muted">
          <Icon className="h-10 w-10" strokeWidth={1.25} />
        </div>
      ) : (
        <img
          src={src(640)}
          srcSet={[400, 640, 960].map((w) => `${src(w)} ${w}w`).join(', ')}
          sizes={sizes}
          alt={alt}
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      )}
    </div>
  );
}
