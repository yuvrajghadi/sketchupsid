import { useEffect, useState } from 'react';
import type { Artwork } from '../../types/artwork';

interface ArtworkImageProps {
  artwork: Pick<Artwork, 'id' | 'title' | 'medium' | 'widthInches' | 'heightInches' | 'imageUrl'>;
  className?: string;
  imgClassName?: string;
  alt?: string;
  priority?: boolean;
}

export function ArtworkImage({
  artwork,
  className = '',
  imgClassName = '',
  alt,
  priority = false,
}: ArtworkImageProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [artwork.imageUrl]);

  if (!artwork.imageUrl || failed) {
    return (
      <div
        role="img"
        aria-label={alt ?? `${artwork.title} — artwork preview unavailable`}
        style={{ aspectRatio: `${artwork.widthInches} / ${artwork.heightInches}` }}
        className={`relative flex w-full max-w-full flex-col items-center justify-center border border-[#171717]/15 bg-[#ECE7DD] p-6 text-center ${className}`}
      >
        <p className="font-mono text-[10px] tracking-[0.18em] text-[#77716A] uppercase">
          Artwork preview unavailable
        </p>
        <p className="mt-1 font-serif text-sm text-[#171717]/75">{artwork.title}</p>
      </div>
    );
  }

  return (
    <div className={`relative inline-flex items-center justify-center overflow-hidden ${className}`}>
      <img
        src={artwork.imageUrl}
        alt={alt ?? `${artwork.title} — ${artwork.medium}`}
        loading={priority ? 'eager' : 'lazy'}
        decoding={priority ? 'sync' : 'async'}
        onError={() => {
          if (!failed) {
            setFailed(true);
          }
        }}
        className={`block h-auto max-h-full w-auto max-w-full object-contain ${imgClassName}`}
      />
    </div>
  );
}
