export interface CompressedPhotoResult {
  dataUrl: string;
  filename: string;
  mimeType: string;
  originalBytes: number;
  compressedBytes: number;
  width: number;
  height: number;
}

const MAX_LONG_SIDE = 1024;
const JPEG_QUALITY = 0.7;

export async function resizeAndCompressPhoto(
  file: File,
): Promise<CompressedPhotoResult> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode selected image.'));
      el.src = objectUrl;
    });

    const naturalW = img.naturalWidth || img.width || 1024;
    const naturalH = img.naturalHeight || img.height || 768;
    const longSide = Math.max(naturalW, naturalH);
    const scale = longSide > MAX_LONG_SIDE ? MAX_LONG_SIDE / longSide : 1;

    const targetW = Math.max(1, Math.round(naturalW * scale));
    const targetH = Math.max(1, Math.round(naturalH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context is unavailable.');
    }
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
    const base64Part = dataUrl.split(',')[1] || '';
    const compressedBytes = Math.round((base64Part.length * 3) / 4);
    const cleanName = file.name.replace(/\.[^.]+$/, '') || 'photo';

    return {
      dataUrl,
      filename: `${cleanName}.jpg`,
      mimeType: 'image/jpeg',
      originalBytes: file.size,
      compressedBytes,
      width: targetW,
      height: targetH,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
