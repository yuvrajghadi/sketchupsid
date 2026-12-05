import { useMemo, useState } from 'react';
import type { Artwork } from '../../types/artwork';
import { generateProceduralArtworkDataUrl } from '../../utils/imageUtils';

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
  const [loaded, setLoaded] = useState(false);

  const fallbackSrc = useMemo(
    () =>
      generateProceduralArtworkDataUrl({
        id: artwork.id,
        title: artwork.title,
        medium: artwork.medium,
        widthInches: artwork.widthInches,
        heightInches: artwork.heightInches,
      }),
    [artwork.id, artwork.title, artwork.medium, artwork.widthInches, artwork.heightInches]
  );

  const effectiveSrc = !artwork.imageUrl || failed ? fallbackSrc : artwork.imageUrl;

  return (
    <div
      className={`relative overflow-hidden bg-[#F1EDE4] ${className}`}
      style={{ aspectRatio: `${artwork.widthInches} / ${artwork.heightInches}` }}
    >
      {!loaded && (
        <div
          aria-hidden="true"
          className="absolute inset-0 animate-pulse bg-[#EBE6DC]"
        />
      )}
      <img
        src={effectiveSrc}
        alt={alt ?? `${artwork.title} — ${artwork.medium}`}
        loading={priority ? 'eager' : 'lazy'}
        decoding="async"
        onLoad={() => setLoaded(true)}
        onError={() => {
          if (!failed) {
            setFailed(true);
            setLoaded(true);
          }
        }}
        className={`h-full w-full object-contain transition-opacity duration-500 ${
          loaded ? 'opacity-100' : 'opacity-0'
        } ${imgClassName}`}
      />
    </div>
  );
}
