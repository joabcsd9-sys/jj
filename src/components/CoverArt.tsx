import { useEffect, useState } from 'react';
import { Disc3 } from 'lucide-react';
import type { CoverKey } from '../lib/types';
import { getCoverSrc, getCoverTint } from '../lib/covers';
import { getCoverObjectUrl } from '../lib/localDb';

interface CoverArtProps {
  coverKey?: CoverKey;
  coverId?: string;
  fallbackCoverId?: string;
  alt: string;
  className?: string;
  imgClassName?: string;
}

export function CoverArt({
  coverKey,
  coverId,
  fallbackCoverId,
  alt,
  className = '',
  imgClassName = '',
}: CoverArtProps) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setFailed(false);

    const resolve = async () => {
      if (coverId) {
        const primary = await getCoverObjectUrl(coverId);
        if (active && primary) {
          setBlobUrl(primary);
          return;
        }
      }
      if (fallbackCoverId && fallbackCoverId !== coverId) {
        const secondary = await getCoverObjectUrl(fallbackCoverId);
        if (active && secondary) {
          setBlobUrl(secondary);
          return;
        }
      }
      if (active) setBlobUrl(null);
    };

    void resolve();
    return () => {
      active = false;
    };
  }, [coverId, fallbackCoverId]);

  const src = blobUrl || getCoverSrc(coverKey);
  const tint = getCoverTint(coverKey);

  return (
    <div
      className={`relative overflow-hidden shrink-0 select-none ${className}`}
      style={{ background: `linear-gradient(145deg, ${tint} 0%, #0D0D10 100%)` }}
    >
      {!failed ? (
        <img
          src={src}
          alt={alt}
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => {
            if (blobUrl) {
              setBlobUrl(null);
            } else {
              setFailed(true);
            }
          }}
          className={`w-full h-full object-cover ${imgClassName}`}
        />
      ) : (
        <div className="w-full h-full flex items-center justify-center text-white/40">
          <Disc3 className="w-1/3 h-1/3" />
        </div>
      )}
    </div>
  );
}
