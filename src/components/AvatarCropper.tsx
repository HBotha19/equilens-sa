import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { CropView, MAX_ZOOM, avatarFromCrop, clampView, cropRect, displayedSize, zoomView } from '../utils/avatar';

interface AvatarCropperProps {
  file: File;
  onConfirm: (dataUrl: string) => void;
  onCancel: () => void;
}

// The sizes the app shows the photo at
const PREVIEWS = [
  { size: 48, label: 'Profile' },
  { size: 44, label: 'Share card' },
  { size: 32, label: 'Header' },
];

/**
 * Move and Scale, as on iPhone: drag the photo inside the circle, pinch or slide to zoom, and see it
 * at the sizes the app shows. Only the chosen square becomes the 256 x 256 profile photo.
 */
export const AvatarCropper: React.FC<AvatarCropperProps> = ({ file, onConfirm, onCancel }) => {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [src, setSrc] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<CropView>({ zoom: 1, offsetX: 0, offsetY: 0 });
  const [viewport, setViewport] = useState(300);
  const frameRef = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ distance: number; zoom: number } | null>(null);

  // Show the picked photo; its object URL lives as long as the cropper
  useEffect(() => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      if (!image.naturalWidth || !image.naturalHeight) setError("That photo couldn't be read.");
      else {
        setImg(image);
        setSrc(url);
      }
    };
    image.onerror = () => setError("That file couldn't be opened as a photo. Try a JPEG or PNG.");
    image.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);

  // The crop square fills the width, up to 340 px
  useLayoutEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const measure = () => setViewport(frame.clientWidth || 300);
    measure();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    observer?.observe(frame);
    return () => observer?.disconnect();
  }, []);

  const natural = img ? { w: img.naturalWidth, h: img.naturalHeight } : null;
  const update = (change: (v: CropView) => CropView) =>
    setView((v) => (natural ? clampView(natural.w, natural.h, viewport, change(v)) : v));

  // Keep the photo covering the circle when the frame resizes
  useEffect(() => {
    if (natural) setView((v) => clampView(natural.w, natural.h, viewport, v));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewport, img]);

  // Mouse wheel / trackpad zoom on desktop (a native listener, so the page doesn't scroll too)
  useEffect(() => {
    const frame = frameRef.current;
    if (!frame || !img) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.08 : 1 / 1.08;
      setView((v) => clampView(img.naturalWidth, img.naturalHeight, viewport, zoomView(v, v.zoom * factor)));
    };
    frame.addEventListener('wheel', onWheel, { passive: false });
    return () => frame.removeEventListener('wheel', onWheel);
  }, [img, viewport]);

  const distance = () => {
    const [a, b] = [...pointers.current.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };

  const onPointerDown = (e: React.PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) pinch.current = { distance: distance(), zoom: view.zoom };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const previous = pointers.current.get(e.pointerId);
    if (!previous) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size >= 2 && pinch.current) {
      const start = pinch.current;
      const next = start.zoom * (distance() / Math.max(1, start.distance));
      update((v) => zoomView(v, next));
    } else if (pointers.current.size === 1) {
      const dx = e.clientX - previous.x;
      const dy = e.clientY - previous.y;
      update((v) => ({ ...v, offsetX: v.offsetX + dx, offsetY: v.offsetY + dy }));
    }
  };
  const onPointerEnd = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
  };

  const confirm = () => {
    if (!img || !natural) return;
    try {
      onConfirm(avatarFromCrop(img, cropRect(natural.w, natural.h, viewport, view)));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  // The photo's size and place in a frame of `frame` px, scaled from the crop viewport
  const placed = (frame: number) => {
    if (!natural) return {};
    const shown = displayedSize(natural.w, natural.h, viewport, view.zoom);
    const k = frame / viewport;
    return {
      width: shown.width * k,
      height: shown.height * k,
      left: (viewport / 2 - shown.width / 2 + view.offsetX) * k,
      top: (viewport / 2 - shown.height / 2 + view.offsetY) * k,
    };
  };

  return (
    <div className="fixed inset-0 z-[60] bg-black text-white flex flex-col animate-fadeIn" role="dialog" aria-modal="true" aria-label="Move and scale your photo">
      <div className="flex items-center justify-between px-4 pt-[max(env(safe-area-inset-top),0.75rem)] pb-3">
        <button type="button" onClick={onCancel} className="text-[17px] text-white cursor-pointer">
          Cancel
        </button>
        <h2 className="text-[17px] font-semibold">Move and Scale</h2>
        <button type="button" onClick={confirm} disabled={!img} className="text-[17px] font-semibold text-[#0A84FF] cursor-pointer disabled:opacity-40">
          Use Photo
        </button>
      </div>

      <div className="flex-1 flex flex-col items-center justify-center gap-6 px-4 overflow-y-auto">
        <div
          ref={frameRef}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerEnd}
          onPointerCancel={onPointerEnd}
          className="relative w-full max-w-[340px] aspect-square overflow-hidden select-none cursor-grab active:cursor-grabbing"
          style={{ touchAction: 'none' }}
          aria-label="Drag to move the photo, pinch to zoom"
        >
          {src && <img src={src} alt="" draggable={false} className="absolute max-w-none pointer-events-none" style={placed(viewport)} />}
          {/* Everything outside the circle is dimmed: the circle is what the app shows */}
          <div className="absolute inset-0 rounded-full pointer-events-none ring-2 ring-white/80" style={{ boxShadow: '0 0 0 9999px rgba(0,0,0,0.6)' }} />
          {!img && !error && (
            <span className="absolute inset-0 flex items-center justify-center">
              <span className="w-6 h-6 border-2 border-white border-t-transparent rounded-full animate-spin" />
            </span>
          )}
        </div>

        {error && <p className="text-[13px] text-[#FF6961] text-center">{error}</p>}

        <div className="w-full max-w-[340px] flex items-center gap-3">
          <Minus className="w-4 h-4 text-white/60 shrink-0" />
          <input
            type="range"
            min={1}
            max={MAX_ZOOM}
            step={0.01}
            value={view.zoom}
            aria-label="Zoom"
            onChange={(e) => update((v) => zoomView(v, Number(e.target.value)))}
            className="w-full accent-[#0A84FF]"
          />
          <Plus className="w-4 h-4 text-white/60 shrink-0" />
        </div>

        <div className="space-y-2 text-center">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-white/50">How it looks in EquiLens</span>
          <div className="flex items-end justify-center gap-5">
            {PREVIEWS.map(({ size, label }) => (
              <span key={label} className="flex flex-col items-center gap-1.5">
                <span className="relative rounded-full overflow-hidden bg-white/10" style={{ width: size, height: size }}>
                  {src && <img src={src} alt="" draggable={false} className="absolute max-w-none" style={placed(size)} />}
                </span>
                <span className="text-[10px] text-white/60">{label}</span>
              </span>
            ))}
          </div>
        </div>
        <p className="text-[12px] text-white/50 pb-6">Drag to move · Pinch or slide to zoom</p>
      </div>
    </div>
  );
};
