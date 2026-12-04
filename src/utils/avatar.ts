// Turns a picked photo into the small square image a public profile shows.
// The crop math is pure (and tested); the drawing needs a browser.

export const AVATAR_SIZE = 256;
export const MAX_ZOOM = 4;
const MAX_DATA_URL_LENGTH = 140_000; // under the database's 150 kB limit

export interface CropView {
  zoom: number; // 1 = the photo just covers the crop circle's square
  offsetX: number; // px the photo is moved from centred, in the crop viewport
  offsetY: number;
}

/** How big the photo is drawn in a square viewport: it always covers it, then `zoom` enlarges it */
export function displayedSize(naturalWidth: number, naturalHeight: number, viewport: number, zoom: number) {
  const scale = (viewport / Math.min(naturalWidth, naturalHeight)) * zoom;
  return { width: naturalWidth * scale, height: naturalHeight * scale, scale };
}

/** Keeps the photo covering the whole viewport: it can't be dragged so far that an edge shows */
export function clampView(naturalWidth: number, naturalHeight: number, viewport: number, view: CropView): CropView {
  const zoom = Math.min(MAX_ZOOM, Math.max(1, view.zoom));
  const { width, height } = displayedSize(naturalWidth, naturalHeight, viewport, zoom);
  const maxX = (width - viewport) / 2;
  const maxY = (height - viewport) / 2;
  return {
    zoom,
    offsetX: Math.min(maxX, Math.max(-maxX, view.offsetX)),
    offsetY: Math.min(maxY, Math.max(-maxY, view.offsetY)),
  };
}

/** Zooms around the circle's centre: whatever is in the middle of the circle stays there */
export function zoomView(view: CropView, zoom: number): CropView {
  const next = Math.min(MAX_ZOOM, Math.max(1, zoom));
  const k = next / view.zoom;
  return { zoom: next, offsetX: view.offsetX * k, offsetY: view.offsetY * k };
}

/** The square of the original photo (in its own pixels) that the viewport shows */
export function cropRect(naturalWidth: number, naturalHeight: number, viewport: number, view: CropView) {
  const v = clampView(naturalWidth, naturalHeight, viewport, view);
  const { width, height, scale } = displayedSize(naturalWidth, naturalHeight, viewport, v.zoom);
  const left = viewport / 2 - width / 2 + v.offsetX; // the photo's left edge, in viewport px
  const top = viewport / 2 - height / 2 + v.offsetY;
  return { sx: -left / scale + 0, sy: -top / scale + 0, side: viewport / scale }; // + 0: never -0
}

export function loadImage(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("That file couldn't be opened as a photo."));
    };
    img.src = url; // browsers apply the photo's own rotation (EXIF) when drawing it
  });
}

/**
 * Draws one square of the photo at 256 x 256, as WebP where the browser can encode it (older
 * Safari can't), else JPEG, shrinking the quality until it fits under ~140 kB.
 */
export function avatarFromCrop(img: HTMLImageElement, rect: { sx: number; sy: number; side: number }, size = AVATAR_SIZE): string {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error("This browser can't resize photos.");
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, rect.sx, rect.sy, rect.side, rect.side, 0, 0, size, size);

  let url = canvas.toDataURL('image/webp', 0.82);
  if (!url.startsWith('data:image/webp')) url = canvas.toDataURL('image/jpeg', 0.82);
  for (const quality of [0.7, 0.55, 0.4]) {
    if (url.length <= MAX_DATA_URL_LENGTH) break;
    url = canvas.toDataURL('image/jpeg', quality);
  }
  if (url.length > MAX_DATA_URL_LENGTH) throw new Error('That photo is too detailed to use. Try another one.');
  return url;
}

/** The middle square of a photo at 256 x 256 (no cropping step) */
export async function squareAvatarDataUrl(file: Blob, size = AVATAR_SIZE): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('Choose a photo (JPEG, PNG, HEIC or WebP).');
  const img = await loadImage(file);
  if (!img.naturalWidth || !img.naturalHeight) throw new Error("That photo couldn't be read.");
  return avatarFromCrop(img, cropRect(img.naturalWidth, img.naturalHeight, size, { zoom: 1, offsetX: 0, offsetY: 0 }), size);
}
