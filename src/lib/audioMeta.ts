export interface ParsedAudioMeta {
  title: string;
  artist: string;
  album: string;
  trackNumber: number;
  duration: number;
  relativePath: string;
  coverBlob?: Blob;
}

const SUPPORTED_EXT_RE = /\.(mp3|wav|flac|m4a|mp4|aac|ogg|oga|opus|webm)$/i;

export function isSupportedAudioFile(file: File): boolean {
  if (SUPPORTED_EXT_RE.test(file.name)) return true;
  if (file.type && file.type.startsWith('audio/')) return true;
  return false;
}

function decodeId3Text(bytes: Uint8Array): string {
  if (bytes.length === 0) return '';
  const encoding = bytes[0];
  const payload = bytes.slice(1);
  try {
    if (encoding === 1 || encoding === 2) {
      const decoder = new TextDecoder(encoding === 2 ? 'utf-16be' : 'utf-16');
      return decoder.decode(payload).replace(/\0/g, '').trim();
    }
    if (encoding === 3) {
      return new TextDecoder('utf-8').decode(payload).replace(/\0/g, '').trim();
    }
    return new TextDecoder('iso-8859-1').decode(payload).replace(/\0/g, '').trim();
  } catch {
    return '';
  }
}

function parseSynchsafe(view: DataView, offset: number): number {
  return (
    ((view.getUint8(offset) & 0x7f) << 21) |
    ((view.getUint8(offset + 1) & 0x7f) << 14) |
    ((view.getUint8(offset + 2) & 0x7f) << 7) |
    (view.getUint8(offset + 3) & 0x7f)
  );
}

function removeUnsync(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes.length);
  let j = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    out[j] = bytes[i];
    j += 1;
    if (bytes[i] === 0xff && i + 1 < bytes.length && bytes[i + 1] === 0x00) {
      i += 1;
    }
  }
  return out.slice(0, j);
}

function sniffImageMime(bytes: Uint8Array, fallback = 'image/jpeg'): string {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'image/png';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return fallback;
}

function parseApicFrame(rawBytes: Uint8Array, isUnsync: boolean): { blob: Blob; pictureType: number } | null {
  const data = isUnsync ? removeUnsync(rawBytes) : rawBytes;
  if (data.length < 16) return null;

  const encoding = data[0];
  let idx = 1;

  // Null-terminated MIME type (ASCII)
  let mimeEnd = idx;
  while (mimeEnd < data.length && data[mimeEnd] !== 0) mimeEnd += 1;
  const rawMime = new TextDecoder('iso-8859-1').decode(data.slice(idx, mimeEnd)).trim().toLowerCase();
  idx = mimeEnd + 1;
  if (idx >= data.length) return null;

  // Picture type byte (0x03 = Front cover)
  const pictureType = data[idx];
  idx += 1;

  // Skip null-terminated description based on encoding
  if (encoding === 1 || encoding === 2) {
    while (idx + 1 < data.length) {
      if (data[idx] === 0 && data[idx + 1] === 0) {
        idx += 2;
        break;
      }
      idx += 2;
    }
  } else {
    while (idx < data.length && data[idx] !== 0) idx += 1;
    idx += 1;
  }

  if (idx >= data.length) return null;
  const imgBytes = data.slice(idx);
  if (imgBytes.length < 64) return null;

  let mime = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
  if (!mime.startsWith('image/')) {
    mime = sniffImageMime(imgBytes);
  }
  return {
    blob: new Blob([imgBytes], { type: mime }),
    pictureType,
  };
}

function parsePic22Frame(rawBytes: Uint8Array): { blob: Blob; pictureType: number } | null {
  if (rawBytes.length < 16) return null;
  const encoding = rawBytes[0];
  const fmt = String.fromCharCode(rawBytes[1], rawBytes[2], rawBytes[3]).toUpperCase();
  const pictureType = rawBytes[4];
  let idx = 5;

  if (encoding === 1 || encoding === 2) {
    while (idx + 1 < rawBytes.length) {
      if (rawBytes[idx] === 0 && rawBytes[idx + 1] === 0) {
        idx += 2;
        break;
      }
      idx += 2;
    }
  } else {
    while (idx < rawBytes.length && rawBytes[idx] !== 0) idx += 1;
    idx += 1;
  }

  if (idx >= rawBytes.length) return null;
  const imgBytes = rawBytes.slice(idx);
  if (imgBytes.length < 64) return null;

  const mime = fmt === 'PNG' ? 'image/png' : sniffImageMime(imgBytes, 'image/jpeg');
  return { blob: new Blob([imgBytes], { type: mime }), pictureType };
}

async function readId3v2Tags(file: File): Promise<Partial<ParsedAudioMeta>> {
  try {
    // First read 10-byte header to check ID3 magic bytes and discover real tag size (handles big HD album covers)
    const headerBuf = await file.slice(0, 10).arrayBuffer();
    const headerView = new DataView(headerBuf);
    if (headerView.byteLength < 10) return {};
    if (
      headerView.getUint8(0) !== 0x49 ||
      headerView.getUint8(1) !== 0x44 ||
      headerView.getUint8(2) !== 0x33
    ) {
      return {};
    }

    const version = headerView.getUint8(3);
    const headerFlags = headerView.getUint8(5);
    const globalUnsync = (headerFlags & 0x80) !== 0;
    const tagSize = parseSynchsafe(headerView, 6);
    const maxRead = Math.min(file.size, 10 + tagSize, 6 * 1024 * 1024);

    const slice = await file.slice(0, maxRead).arrayBuffer();
    const view = new DataView(slice);
    const limit = Math.min(view.byteLength, 10 + tagSize);

    let offset = 10;
    // Skip extended header if present in v2.3 / v2.4
    if ((version === 3 || version === 4) && (headerFlags & 0x40) !== 0 && offset + 4 <= limit) {
      const extSize =
        version === 4 ? parseSynchsafe(view, offset) : view.getUint32(offset, false) + 4;
      offset += Math.max(0, extSize);
    }

    const result: Partial<ParsedAudioMeta> = {};
    let bestPicPriority = -1;

    if (version === 2) {
      // ID3v2.2: 3-char frame ID + 3-byte size
      while (offset + 6 <= limit) {
        const frameId = String.fromCharCode(
          view.getUint8(offset),
          view.getUint8(offset + 1),
          view.getUint8(offset + 2)
        );
        if (!/^[A-Z0-9]{3}$/.test(frameId)) break;
        const frameSize =
          (view.getUint8(offset + 3) << 16) |
          (view.getUint8(offset + 4) << 8) |
          view.getUint8(offset + 5);
        if (frameSize <= 0 || offset + 6 + frameSize > limit) break;
        const frameBytes = new Uint8Array(slice, offset + 6, frameSize);

        if (frameId === 'TT2') result.title = decodeId3Text(frameBytes) || result.title;
        if (frameId === 'TP1') result.artist = decodeId3Text(frameBytes) || result.artist;
        if (frameId === 'TAL') result.album = decodeId3Text(frameBytes) || result.album;
        if (frameId === 'TRK') {
          const parsed = Number.parseInt(decodeId3Text(frameBytes).split('/')[0], 10);
          if (Number.isFinite(parsed) && parsed > 0) result.trackNumber = parsed;
        }
        if (frameId === 'PIC') {
          const parsedPic = parsePic22Frame(globalUnsync ? removeUnsync(frameBytes) : frameBytes);
          if (parsedPic) {
            const prio = parsedPic.pictureType === 3 ? 2 : 1;
            if (prio > bestPicPriority) {
              bestPicPriority = prio;
              result.coverBlob = parsedPic.blob;
            }
          }
        }
        offset += 6 + frameSize;
      }
      return result;
    }

    while (offset + 10 <= limit) {
      const frameId = String.fromCharCode(
        view.getUint8(offset),
        view.getUint8(offset + 1),
        view.getUint8(offset + 2),
        view.getUint8(offset + 3)
      );
      if (!/^[A-Z0-9]{4}$/.test(frameId)) break;
      let rawFrameSize =
        version === 4 ? parseSynchsafe(view, offset + 4) : view.getUint32(offset + 4, false);
      // Some tagging tools mistakenly write ID3v2.4 frame sizes as standard 32-bit big-endian ints
      if (version === 4 && (rawFrameSize <= 0 || offset + 10 + rawFrameSize > limit)) {
        const beSize = view.getUint32(offset + 4, false);
        if (beSize > 0 && offset + 10 + beSize <= limit) {
          rawFrameSize = beSize;
        }
      }
      const frameFlags2 = view.getUint8(offset + 9);
      const frameUnsync = globalUnsync || (version === 4 && (frameFlags2 & 0x02) !== 0);
      const dataLengthIndicator = version === 4 && (frameFlags2 & 0x01) !== 0 ? 4 : 0;

      if (rawFrameSize <= 0 || offset + 10 + rawFrameSize > limit) break;
      const frameBytes = new Uint8Array(
        slice,
        offset + 10 + dataLengthIndicator,
        Math.max(0, rawFrameSize - dataLengthIndicator)
      );

      if (frameId === 'TIT2') result.title = decodeId3Text(frameBytes) || result.title;
      if (frameId === 'TPE1') result.artist = decodeId3Text(frameBytes) || result.artist;
      if (frameId === 'TALB') result.album = decodeId3Text(frameBytes) || result.album;
      if (frameId === 'TRCK') {
        const parsed = Number.parseInt(decodeId3Text(frameBytes).split('/')[0], 10);
        if (Number.isFinite(parsed) && parsed > 0) result.trackNumber = parsed;
      }
      if (frameId === 'APIC') {
        const parsedPic = parseApicFrame(frameBytes, frameUnsync);
        if (parsedPic) {
          const prio = parsedPic.pictureType === 3 ? 2 : 1;
          if (prio > bestPicPriority) {
            bestPicPriority = prio;
            result.coverBlob = parsedPic.blob;
          }
        }
      }
      offset += 10 + rawFrameSize;
    }
    return result;
  } catch {
    return {};
  }
}

async function readFlacMetadata(file: File): Promise<Partial<ParsedAudioMeta>> {
  const lower = file.name.toLowerCase();
  if (!lower.endsWith('.flac') && !file.type.includes('flac')) return {};
  try {
    const maxRead = Math.min(file.size, 6 * 1024 * 1024);
    const buf = await file.slice(0, maxRead).arrayBuffer();
    const view = new DataView(buf);
    if (view.byteLength < 8) return {};
    // 'fLaC' magic header
    if (
      view.getUint8(0) !== 0x66 ||
      view.getUint8(1) !== 0x4c ||
      view.getUint8(2) !== 0x61 ||
      view.getUint8(3) !== 0x43
    ) {
      return {};
    }

    const result: Partial<ParsedAudioMeta> = {};
    let offset = 4;
    let isLast = false;

    while (!isLast && offset + 4 <= view.byteLength) {
      const head = view.getUint8(offset);
      isLast = (head & 0x80) !== 0;
      const blockType = head & 0x7f;
      const blockLen =
        (view.getUint8(offset + 1) << 16) |
        (view.getUint8(offset + 2) << 8) |
        view.getUint8(offset + 3);
      offset += 4;
      if (offset + blockLen > view.byteLength) break;

      if (blockType === 4) {
        // Vorbis comments
        const vendorLen = view.getUint32(offset, true);
        let p = offset + 4 + vendorLen;
        if (p + 4 <= offset + blockLen) {
          const count = view.getUint32(p, true);
          p += 4;
          const dec = new TextDecoder('utf-8');
          for (let i = 0; i < count && p + 4 <= offset + blockLen; i += 1) {
            const cLen = view.getUint32(p, true);
            p += 4;
            if (p + cLen > offset + blockLen) break;
            const entry = dec.decode(new Uint8Array(buf, p, cLen));
            p += cLen;
            const eq = entry.indexOf('=');
            if (eq > 0) {
              const key = entry.slice(0, eq).toUpperCase();
              const val = entry.slice(eq + 1).trim();
              if (key === 'TITLE' && val) result.title = val;
              if (key === 'ARTIST' && val) result.artist = val;
              if (key === 'ALBUM' && val) result.album = val;
              if (key === 'TRACKNUMBER' && val) {
                const n = Number.parseInt(val.split('/')[0], 10);
                if (Number.isFinite(n) && n > 0) result.trackNumber = n;
              }
            }
          }
        }
      } else if (blockType === 6 && !result.coverBlob) {
        // PICTURE block
        let p = offset;
        const end = offset + blockLen;
        if (p + 8 <= end) {
          p += 4; // skip pictureType
          const mimeLen = view.getUint32(p, false);
          p += 4;
          if (p + mimeLen + 4 <= end) {
            const mime = new TextDecoder('iso-8859-1').decode(new Uint8Array(buf, p, mimeLen));
            p += mimeLen;
            const descLen = view.getUint32(p, false);
            p += 4 + descLen + 16; // skip description + width/height/depth/colors
            if (p + 4 <= end) {
              const dataLen = view.getUint32(p, false);
              p += 4;
              if (dataLen > 64 && p + dataLen <= end) {
                const bytes = new Uint8Array(buf, p, dataLen);
                const finalMime = mime.startsWith('image/') ? mime : sniffImageMime(bytes);
                result.coverBlob = new Blob([bytes], { type: finalMime });
              }
            }
          }
        }
      }

      offset += blockLen;
    }

    return result;
  } catch {
    return {};
  }
}

function readMp4AtomString(view: DataView, start: number, end: number): string {
  let p = start;
  while (p + 8 <= end) {
    const size = view.getUint32(p, false);
    if (size < 8 || p + size > end) break;
    const type = String.fromCharCode(
      view.getUint8(p + 4),
      view.getUint8(p + 5),
      view.getUint8(p + 6),
      view.getUint8(p + 7)
    );
    if (type === 'data' && size > 16) {
      return new TextDecoder('utf-8')
        .decode(new Uint8Array(view.buffer, view.byteOffset + p + 16, size - 16))
        .trim();
    }
    p += size;
  }
  return '';
}

function readMp4CoverAtom(view: DataView, start: number, end: number): Blob | null {
  let p = start;
  while (p + 8 <= end) {
    const size = view.getUint32(p, false);
    if (size < 8 || p + size > end) break;
    const type = String.fromCharCode(
      view.getUint8(p + 4),
      view.getUint8(p + 5),
      view.getUint8(p + 6),
      view.getUint8(p + 7)
    );
    if (type === 'data' && size > 80) {
      const indicator = view.getUint32(p + 8, false);
      const bytes = new Uint8Array(view.buffer, view.byteOffset + p + 16, size - 16).slice();
      const mime = indicator === 14 ? 'image/png' : sniffImageMime(bytes, 'image/jpeg');
      return new Blob([bytes], { type: mime });
    }
    p += size;
  }
  return null;
}

async function readMp4Metadata(file: File): Promise<Partial<ParsedAudioMeta>> {
  const lower = file.name.toLowerCase();
  if (!lower.endsWith('.m4a') && !lower.endsWith('.mp4') && !file.type.includes('mp4')) return {};
  try {
    const maxRead = Math.min(file.size, 8 * 1024 * 1024);
    const buf = await file.slice(0, maxRead).arrayBuffer();
    const view = new DataView(buf);
    const result: Partial<ParsedAudioMeta> = {};

    const walk = (start: number, end: number, depth: number) => {
      if (depth > 8) return;
      let p = start;
      while (p + 8 <= end) {
        const size = view.getUint32(p, false);
        if (size < 8 || p + size > end) break;
        const type = String.fromCharCode(
          view.getUint8(p + 4),
          view.getUint8(p + 5),
          view.getUint8(p + 6),
          view.getUint8(p + 7)
        );

        if (type === 'moov' || type === 'udta' || type === 'ilst') {
          walk(p + 8, p + size, depth + 1);
        } else if (type === 'meta') {
          walk(p + 12, p + size, depth + 1);
        } else if (type === '\xa9nam') {
          result.title = readMp4AtomString(view, p + 8, p + size) || result.title;
        } else if (type === '\xa9ART') {
          result.artist = readMp4AtomString(view, p + 8, p + size) || result.artist;
        } else if (type === '\xa9alb') {
          result.album = readMp4AtomString(view, p + 8, p + size) || result.album;
        } else if (type === 'covr' && !result.coverBlob) {
          const blob = readMp4CoverAtom(view, p + 8, p + size);
          if (blob) result.coverBlob = blob;
        }
        p += size;
      }
    };

    walk(0, view.byteLength, 0);
    return result;
  } catch {
    return {};
  }
}

function readAudioDuration(file: File): Promise<number> {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const audio = document.createElement('audio');
    audio.preload = 'metadata';

    const finish = (dur: number) => {
      audio.src = '';
      URL.revokeObjectURL(objectUrl);
      resolve(Number.isFinite(dur) && dur > 0 ? Math.round(dur) : 0);
    };

    const timer = window.setTimeout(() => finish(0), 3500);

    audio.onloadedmetadata = () => {
      window.clearTimeout(timer);
      finish(audio.duration);
    };

    audio.onerror = () => {
      window.clearTimeout(timer);
      finish(0);
    };

    audio.src = objectUrl;
  });
}

function parseFromFilename(fileName: string): { title: string; artist: string; trackNumber: number } {
  const base = fileName.replace(SUPPORTED_EXT_RE, '').replace(/_/g, ' ').trim();
  let trackNumber = 0;
  let rest = base;

  const numMatch = /^(\d{1,3})\s*[-.\s]\s*(.+)$/.exec(base);
  if (numMatch) {
    trackNumber = Number.parseInt(numMatch[1], 10) || 0;
    rest = numMatch[2].trim();
  }

  const dashParts = rest.split(' - ');
  if (dashParts.length >= 2) {
    return {
      artist: dashParts[0].trim(),
      title: dashParts.slice(1).join(' - ').trim(),
      trackNumber,
    };
  }

  return { title: rest || base || fileName, artist: 'Artista desconhecido', trackNumber };
}

export async function extractAudioHeaderTags(file: File): Promise<{
  title: string;
  artist: string;
  album: string;
  trackNumber: number;
  coverBlob?: Blob;
}> {
  const fromName = parseFromFilename(file.name);
  const lower = file.name.toLowerCase();
  const tags = lower.endsWith('.flac')
    ? await readFlacMetadata(file)
    : lower.endsWith('.m4a') || lower.endsWith('.mp4')
      ? await readMp4Metadata(file)
      : await readId3v2Tags(file);

  return {
    title: (tags.title || fromName.title).slice(0, 180),
    artist: (tags.artist || fromName.artist).slice(0, 140),
    album: (tags.album || '').slice(0, 140),
    trackNumber: tags.trackNumber || fromName.trackNumber || 0,
    coverBlob: tags.coverBlob,
  };
}

/**
 * Compresses an original album cover or user-selected image into a compact
 * JPEG data URL (typically 8–22 KB) so Firestore can store lightweight covers
 * without requiring Firebase Storage.
 */
export async function blobToCompactDataUrl(
  blob: Blob,
  maxSize = 220,
  quality = 0.72
): Promise<string | null> {
  if (!blob || blob.size === 0) return null;
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Falha ao ler imagem da capa.'));
      el.src = objectUrl;
    });

    const scale = Math.min(1, maxSize / Math.max(img.width || 1, img.height || 1));
    const width = Math.max(1, Math.round((img.width || maxSize) * scale));
    const height = Math.max(1, Math.round((img.height || maxSize) * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#0A0A0C';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    if (dataUrl.length <= 115000) return dataUrl;

    // Retry smaller if an image is unusually dense
    const small = canvas.toDataURL('image/jpeg', 0.52);
    return small.length <= 115000 ? small : null;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function extractAudioMetadata(
  file: File,
  fallbackFolderName: string,
  indexFallback: number
): Promise<ParsedAudioMeta> {
  const relativePath = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
  const fromName = parseFromFilename(file.name);

  const lower = file.name.toLowerCase();
  const tagPromise = lower.endsWith('.flac')
    ? readFlacMetadata(file)
    : lower.endsWith('.m4a') || lower.endsWith('.mp4')
      ? readMp4Metadata(file)
      : readId3v2Tags(file);

  const [tags, duration] = await Promise.all([tagPromise, readAudioDuration(file)]);

  return {
    title: (tags.title || fromName.title).slice(0, 180),
    artist: (tags.artist || fromName.artist).slice(0, 140),
    album: (tags.album || fallbackFolderName || 'Single').slice(0, 140),
    trackNumber: tags.trackNumber || fromName.trackNumber || indexFallback,
    duration,
    relativePath: relativePath.slice(0, 300),
    coverBlob: tags.coverBlob,
  };
}
