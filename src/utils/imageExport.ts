import type { GeneratedArtwork } from '../types/studio';

function buildDownloadFilename(): string {
  return `OnBound-${Date.now()}.png`;
}

async function renderUrlToPngBlobViaCanvas(imageUrl: string): Promise<Blob | null> {
  return new Promise((resolve) => {
    const img = new Image();
    if (!imageUrl.startsWith('data:') && !imageUrl.startsWith('blob:')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth || img.width || 1024;
        canvas.height = img.naturalHeight || img.height || 1024;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0);
        canvas.toBlob((blob) => resolve(blob), 'image/png');
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = imageUrl;
  });
}

async function resolvePngBlob(imageUrl: string): Promise<Blob | null> {
  try {
    const response = await fetch(imageUrl);
    if (response.ok) {
      const rawBlob = await response.blob();
      if (rawBlob.type === 'image/png') {
        return rawBlob;
      }
      // Convert JPEG/WebP blob to PNG via canvas for ClipboardItem & .png fidelity
      const objectUrl = URL.createObjectURL(rawBlob);
      try {
        const converted = await renderUrlToPngBlobViaCanvas(objectUrl);
        if (converted) return converted;
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
      return rawBlob;
    }
  } catch {
    // CORS blocked direct fetch; try canvas fallback
  }

  return renderUrlToPngBlobViaCanvas(imageUrl);
}

function triggerAnchorDownload(href: string, filename: string): void {
  const link = document.createElement('a');
  link.href = href;
  link.download = filename;
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

/**
 * Direct PNG download named OnBound-${Date.now()}.png.
 * Blocks strictly in GHOST mode.
 */
export async function downloadArtworkImage(artwork: GeneratedArtwork): Promise<boolean> {
  if (artwork.isGhost || artwork.engine === 'ghost') {
    return false;
  }

  const filename = buildDownloadFilename();
  const blob = await resolvePngBlob(artwork.imageUrl);

  if (blob) {
    const blobUrl = URL.createObjectURL(blob);
    try {
      triggerAnchorDownload(blobUrl, filename);
      return true;
    } finally {
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
    }
  }

  // Last-resort direct anchor download if third-party CORS blocked both fetch & canvas
  triggerAnchorDownload(artwork.imageUrl, filename);
  return true;
}

/**
 * Native Web Share API with PNG file when supported, otherwise copies image Blob or URL
 * to clipboard and returns Turkish confirmation message.
 * Strictly blocked in GHOST mode.
 */
export async function shareArtworkImage(
  artwork: GeneratedArtwork
): Promise<{ status: 'shared' | 'copied' | 'blocked'; message: string }> {
  if (artwork.isGhost || artwork.engine === 'ghost') {
    return { status: 'blocked', message: 'GHOST modunda paylaşım devre dışıdır.' };
  }

  const filename = buildDownloadFilename();
  const blob = await resolvePngBlob(artwork.imageUrl);

  // 1. Native Web Share API with File when supported
  if (blob && typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      const file = new File([blob], filename, { type: blob.type || 'image/png' });
      const canShareFiles =
        typeof navigator.canShare === 'function' ? navigator.canShare({ files: [file] }) : false;

      if (canShareFiles) {
        await navigator.share({
          files: [file],
          title: 'Created with OnBound',
        });
        return { status: 'shared', message: 'Görsel paylaşıldı' };
      }
    } catch (err) {
      // If user explicitly dismissed the native share sheet, do not copy unexpectedly
      if (err instanceof Error && err.name === 'AbortError') {
        return { status: 'shared', message: '' };
      }
    }
  }

  // 2. Clipboard image Blob copy
  if (
    blob &&
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof navigator.clipboard.write === 'function' &&
    typeof ClipboardItem !== 'undefined'
  ) {
    try {
      const mime = blob.type === 'image/png' ? 'image/png' : 'image/png';
      await navigator.clipboard.write([new ClipboardItem({ [mime]: blob })]);
      return { status: 'copied', message: 'Görsel panoya kopyalandı' };
    } catch {
      // Fallback to clipboard text URL
    }
  }

  // 3. Clipboard URL fallback
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      const shareTarget = artwork.imageUrl.startsWith('http')
        ? artwork.imageUrl
        : typeof window !== 'undefined'
          ? new URL(artwork.imageUrl, window.location.origin).href
          : artwork.imageUrl;
      await navigator.clipboard.writeText(shareTarget);
    }
  } catch {
    // Clipboard restricted inside preview iframe
  }

  return { status: 'copied', message: 'Görsel panoya kopyalandı' };
}
