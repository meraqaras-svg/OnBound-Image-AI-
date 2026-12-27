import type { ChatImageAttachment } from '../types/studio';

export const MAX_CHAT_IMAGE_DIMENSION = 1280;
export const MAX_REFERENCE_IMAGE_DIMENSION = 1024;
export const CHAT_IMAGE_JPEG_QUALITY = 0.85;
export const ALLOWED_CHAT_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

export function isAllowedAttachmentMimeType(mime: string): boolean {
  return ALLOWED_CHAT_IMAGE_TYPES.has(mime.trim().toLowerCase());
}

/**
 * Pure proportional downscale helper ensuring neither dimension exceeds maxDim.
 */
export function computeScaledDimensions(
  width: number,
  height: number,
  maxDim: number = MAX_CHAT_IMAGE_DIMENSION
): { width: number; height: number } {
  const safeW = Math.max(1, Math.round(width));
  const safeH = Math.max(1, Math.round(height));
  const limit = Math.max(64, Math.round(maxDim));

  if (safeW <= limit && safeH <= limit) {
    return { width: safeW, height: safeH };
  }

  if (safeW >= safeH) {
    const scale = limit / safeW;
    return {
      width: limit,
      height: Math.max(1, Math.round(safeH * scale)),
    };
  }

  const scale = limit / safeH;
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: limit,
  };
}

export function extractDataUrlParts(dataUrl: string): {
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  base64: string;
} | null {
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl.trim());
  if (!match) return null;
  const mime = match[1].toLowerCase() as 'image/jpeg' | 'image/png' | 'image/webp';
  const base64 = match[2].replace(/\s+/g, '');
  if (!base64) return null;
  return { mimeType: mime, base64 };
}

function loadHtmlImage(
  src: string,
  crossOrigin?: 'anonymous' | 'use-credentials'
): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (crossOrigin) {
      img.crossOrigin = crossOrigin;
    }
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load image for compression.'));
    img.src = src;
  });
}

function renderImageToJpegAttachment(
  img: HTMLImageElement,
  name?: string,
  maxDim: number = MAX_CHAT_IMAGE_DIMENSION
): ChatImageAttachment {
  const naturalW = img.naturalWidth || img.width || 1024;
  const naturalH = img.naturalHeight || img.height || 1024;
  const { width, height } = computeScaledDimensions(naturalW, naturalH, maxDim);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable.');
  }

  // Dark neutral matte fill prevents transparent PNG edges turning muddy when saved as JPEG
  ctx.fillStyle = '#060608';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);

  const dataUrl = canvas.toDataURL('image/jpeg', CHAT_IMAGE_JPEG_QUALITY);
  const parts = extractDataUrlParts(dataUrl);
  if (!parts) {
    throw new Error('Failed to encode compressed JPEG attachment.');
  }

  return {
    dataUrl,
    mimeType: parts.mimeType,
    base64: parts.base64,
    width,
    height,
    name,
  };
}

export async function compressImageBlobToAttachment(
  blob: Blob,
  name?: string,
  maxDim: number = MAX_CHAT_IMAGE_DIMENSION
): Promise<ChatImageAttachment> {
  if (blob.type && !isAllowedAttachmentMimeType(blob.type)) {
    throw new Error('Only PNG, JPG, or WebP images are supported.');
  }

  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await loadHtmlImage(objectUrl);
    return renderImageToJpegAttachment(img, name, maxDim);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function compressImageUrlToAttachment(
  imageUrl: string,
  name?: string,
  maxDim: number = MAX_CHAT_IMAGE_DIMENSION
): Promise<ChatImageAttachment> {
  if (imageUrl.startsWith('data:image/')) {
    const img = await loadHtmlImage(imageUrl);
    return renderImageToJpegAttachment(img, name, maxDim);
  }

  try {
    const res = await fetch(imageUrl);
    if (res.ok) {
      const blob = await res.blob();
      if (!blob.type || blob.type.startsWith('image/')) {
        return await compressImageBlobToAttachment(blob, name, maxDim);
      }
    }
  } catch {
    // Fallback to crossOrigin Image element
  }

  const img = await loadHtmlImage(imageUrl, 'anonymous');
  return renderImageToJpegAttachment(img, name, maxDim);
}
