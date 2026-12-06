import { useEffect, useMemo, useState } from 'react';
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
}: ArtworkImageProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [artwork.imageUrl]);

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
    <div className={`relative inline-flex items-center justify-center overflow-hidden ${className}`}>
      <img
        src={effectiveSrc}
        alt={alt ?? `${artwork.title} — ${artwork.medium}`}
        loading="eager"
        decoding="sync"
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
