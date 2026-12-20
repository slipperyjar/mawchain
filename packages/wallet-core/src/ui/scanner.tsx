/**
 * Camera QR scanner for Send (web wallet only, P08 §2.3). Uses the native BarcodeDetector where the
 * browser has it and falls back to jsQR (loaded on demand, bundled — no remote code).
 */
import { useEffect, useRef, useState } from 'react';
import { Button, Modal } from '@degen/ui';
import { Notice } from './components.tsx';

interface DetectedBarcode {
  rawValue: string;
}
interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<DetectedBarcode[]>;
}
type BarcodeDetectorCtor = new (opts: { formats: string[] }) => BarcodeDetectorLike;

export function QrScanner({
  open,
  onClose,
  onResult,
}: {
  open: boolean;
  onClose: () => void;
  onResult: (text: string) => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let stopped = false;
    let stream: MediaStream | null = null;
    let raf = 0;
    setError(null);
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    const start = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError('This browser cannot use the camera here. Paste the address instead.');
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
          audio: false,
        });
      } catch {
        setError('Camera access was denied. Paste the address instead.');
        return;
      }
      if (stopped) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const video = videoRef.current;
      if (!video) return;
      video.srcObject = stream;
      await video.play().catch(() => undefined);
      const Native = (globalThis as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
      const detector = Native ? new Native({ formats: ['qr_code'] }) : null;
      const jsqr = detector ? null : (await import('jsqr')).default;

      const tick = async () => {
        if (stopped) return;
        if (video.readyState >= 2) {
          try {
            let text: string | null = null;
            if (detector) {
              const codes = await detector.detect(video);
              text = codes[0]?.rawValue ?? null;
            } else if (jsqr && ctx) {
              canvas.width = video.videoWidth;
              canvas.height = video.videoHeight;
              ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
              const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
              text =
                jsqr(img.data, img.width, img.height, { inversionAttempts: 'attemptBoth' })?.data ??
                null;
            }
            if (text && !stopped) {
              onResult(text);
              return;
            }
          } catch {
            // A frame that cannot be read: try the next one.
          }
        }
        raf = requestAnimationFrame(() => void tick());
      };
      raf = requestAnimationFrame(() => void tick());
    };
    void start();
    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [open, onResult]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      eyebrow="[ SCAN ]"
      title="Scan an address"
      footer={
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
      }
    >
      {error ? (
        <Notice tone="warn" title={error} />
      ) : (
        <video
          ref={videoRef}
          className="wl-scanner"
          muted
          playsInline
          aria-label="Camera preview"
        />
      )}
    </Modal>
  );
}

/** Reads a scanned QR: a bare address/name, or a wallet send link (`…/send?to=&denom=&amount=`). */
export function parseScanned(text: string): { to: string; denom?: string; amount?: string } {
  const t = text.trim();
  try {
    const u = new URL(t);
    const to = u.searchParams.get('to');
    if (to) {
      return {
        to,
        denom: u.searchParams.get('denom') ?? undefined,
        amount: u.searchParams.get('amount') ?? undefined,
      };
    }
  } catch {
    // Not a URL: a plain address or name.
  }
  return { to: t.replace(/^[a-z]+:/i, '') };
}
