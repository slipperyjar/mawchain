/**
 * 1:1 crop before upload (P11 §2): drag to pan, slider / wheel / +- keys to zoom, arrow keys to
 * pan. At zoom 1 the shorter side fills the square; the result is drawn into a canvas (≤1024 px).
 */
import { Button, Modal, StencilLabel } from '@degen/ui';
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { MAX_ZOOM, clampOffset, cropRect, cropToBlob } from '../../lib/crop';
import { errorLine } from '../../lib/errors';

const VIEWPORT = 280;
const KEY_STEP = 8;

interface Loaded {
  img: HTMLImageElement;
  url: string;
  w: number;
  h: number;
}

export function CropModal({
  file,
  onCancel,
  onDone,
}: {
  file: File | null;
  onCancel: () => void;
  onDone: (blob: Blob) => void;
}) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [zoom, setZoom] = useState(1);
  const [off, setOff] = useState({ dx: 0, dy: 0 });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const drag = useRef<{ x: number; y: number; dx: number; dy: number } | null>(null);

  useEffect(() => {
    setLoaded(null);
    setZoom(1);
    setOff({ dx: 0, dy: 0 });
    setError(null);
    if (!file) return;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => setLoaded({ img, url, w: img.naturalWidth, h: img.naturalHeight });
    img.onerror = () => setError('This file is not a readable image');
    img.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const pan = (dx: number, dy: number, z = zoom) => {
    if (!loaded) return;
    setOff(clampOffset(loaded.w, loaded.h, z, VIEWPORT, dx, dy));
  };
  const setZoomClamped = (z: number) => {
    const next = Math.max(1, Math.min(MAX_ZOOM, z));
    setZoom(next);
    pan(off.dx, off.dy, next);
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, dx: off.dx, dy: off.dy };
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    pan(d.dx + e.clientX - d.x, d.dy + e.clientY - d.y);
  };
  const onPointerUp = () => {
    drag.current = null;
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-KEY_STEP, 0],
      ArrowRight: [KEY_STEP, 0],
      ArrowUp: [0, -KEY_STEP],
      ArrowDown: [0, KEY_STEP],
    };
    const m = moves[e.key];
    if (m) {
      e.preventDefault();
      pan(off.dx + m[0], off.dy + m[1]);
    } else if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      setZoomClamped(zoom + 0.1);
    } else if (e.key === '-') {
      e.preventDefault();
      setZoomClamped(zoom - 0.1);
    }
  };

  const confirm = async () => {
    if (!loaded) return;
    setBusy(true);
    setError(null);
    try {
      const rect = cropRect(loaded.w, loaded.h, zoom, VIEWPORT, off.dx, off.dy);
      onDone(await cropToBlob(loaded.img, rect));
    } catch (e) {
      setError(errorLine(e));
    } finally {
      setBusy(false);
    }
  };

  const scale = loaded ? (VIEWPORT / Math.min(loaded.w, loaded.h)) * zoom : 1;
  return (
    <Modal
      open={file !== null}
      onClose={onCancel}
      eyebrow="[ CROP 1:1 ]"
      title="Frame your coin"
      description="Drag to move, zoom with the slider. The square is what the board shows."
      size="sm"
      dismissible={!busy}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={() => void confirm()}
            loading={busy}
            disabled={!loaded}
          >
            Use image
          </Button>
        </div>
      }
    >
      <div className="grid justify-items-center gap-4">
        <div
          role="application"
          aria-label="Crop area. Arrow keys move the image, plus and minus zoom."
          tabIndex={0}
          className="pump-crop relative overflow-hidden border border-line-strong bg-mud-950 focus-visible:outline-2 focus-visible:outline-chem"
          style={{ width: VIEWPORT, height: VIEWPORT }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onKeyDown={onKeyDown}
          onWheel={(e) => setZoomClamped(zoom - Math.sign(e.deltaY) * 0.1)}
        >
          {loaded && (
            <img
              src={loaded.url}
              alt=""
              draggable={false}
              className="pointer-events-none absolute max-w-none"
              style={{
                width: loaded.w * scale,
                height: loaded.h * scale,
                left: (VIEWPORT - loaded.w * scale) / 2 + off.dx,
                top: (VIEWPORT - loaded.h * scale) / 2 + off.dy,
              }}
            />
          )}
          {!loaded && !error && (
            <span className="absolute inset-0 grid place-items-center">
              <StencilLabel tone="faint">LOADING…</StencilLabel>
            </span>
          )}
        </div>
        <label className="grid w-full gap-1 text-13 text-bone-dim">
          Zoom
          <input
            type="range"
            min={1}
            max={MAX_ZOOM}
            step={0.01}
            value={zoom}
            onChange={(e) => setZoomClamped(Number(e.target.value))}
            className="w-full accent-chem"
          />
        </label>
        {error && (
          <p role="alert" className="dg-field__error m-0">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
