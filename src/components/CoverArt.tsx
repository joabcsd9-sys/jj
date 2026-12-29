import { useEffect, useState } from 'react';
import { Disc3 } from 'lucide-react';
import type { CoverKey } from '../lib/types';
import { getCoverSrc, getCoverTint } from '../lib/covers';
import { getCoverObjectUrl } from '../lib/localDb';

interface CoverArtProps {
  coverKey?: CoverKey;
  coverUrl?: string;
  fallbackCoverUrl?: string;
  coverId?: string;
  fallbackCoverId?: string;
  alt: string;
  className?: string;
  imgClassName?: string;
}

const SAFE_DATA_IMAGE_RE = /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/;

function isSafeRemoteUrl(raw?: string): string | null {
  if (!raw) return null;
  if (raw.startsWith('data:')) {
    return raw.length <= 120000 && SAFE_DATA_IMAGE_RE.test(raw) ? raw : null;
  }
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

export function CoverArt({
  coverKey,
  coverUrl,
  fallbackCoverUrl,
  coverId,
  fallbackCoverId,
  alt,
  className = '',
  imgClassName = '',
}: CoverArtProps) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [remoteFailed, setRemoteFailed] = useState(false);
  const [fallbackRemoteFailed, setFallbackRemoteFailed] = useState(false);
  const [presetFailed, setPresetFailed] = useState(false);

  const primaryRemote = !remoteFailed ? isSafeRemoteUrl(coverUrl) : null;
  const secondaryRemote = !fallbackRemoteFailed ? isSafeRemoteUrl(fallbackCoverUrl) : null;

  useEffect(() => {
    setRemoteFailed(false);
    setFallbackRemoteFailed(false);
    setPresetFailed(false);
  }, [coverUrl, fallbackCoverUrl, coverKey]);

  useEffect(() => {
    if (primaryRemote || secondaryRemote) {
      setBlobUrl(null);
      return;
    }

    let active = true;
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
  }, [primaryRemote, secondaryRemote, coverId, fallbackCoverId]);

  const src = primaryRemote || secondaryRemote || blobUrl || getCoverSrc(coverKey);
  const tint = getCoverTint(coverKey);

  return (
    <div
      className={`relative overflow-hidden shrink-0 select-none ${className}`}
      style={{ background: `linear-gradient(145deg, ${tint} 0%, #0D0D10 100%)` }}
    >
      {!presetFailed ? (
        <img
          src={src}
          alt={alt}
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => {
            if (primaryRemote) {
              setRemoteFailed(true);
            } else if (secondaryRemote) {
              setFallbackRemoteFailed(true);
            } else if (blobUrl) {
              setBlobUrl(null);
            } else {
              setPresetFailed(true);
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
