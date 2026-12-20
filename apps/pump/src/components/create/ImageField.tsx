/**
 * Coin image (P11 §2): drag-and-drop or pick, crop 1:1, upload to media before signing. GIFs are
 * uploaded as they are (cropping would drop the animation; the server re-encodes to webp). When
 * this network's media host is not an allowed image scheme (localnet serves http), the form says
 * so and the coin deploys without an on-chain image instead of failing on chain.
 */
import type { MediaUpload } from '@degen/sdk';
import { Button, LiveDot, TokenAvatar, cn } from '@degen/ui';
import { ImagePlus, Trash2 } from 'lucide-react';
import { useId, useRef, useState, type DragEvent } from 'react';
import { useMediaUpload } from '../../hooks/useMediaUpload';
import { ACCEPTED_TYPES, checkImageFile } from '../../lib/crop';
import { errorLine } from '../../lib/errors';
import { CropModal } from './CropModal';

export interface ImageValue {
  url: string;
  sha256: string;
}

export function ImageField({
  value,
  onChange,
  schemeError,
  seed,
}: {
  value: ImageValue | null;
  onChange: (v: ImageValue | null) => void;
  /** why the uploaded URL cannot go on chain (validateImageUri), or null */
  schemeError: string | null;
  seed: string;
}) {
  const id = useId().replace(/:/g, '');
  const input = useRef<HTMLInputElement>(null);
  const [cropping, setCropping] = useState<File | null>(null);
  const [over, setOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { upload, ready } = useMediaUpload();

  const send = async (blob: Blob, filename: string) => {
    setError(null);
    try {
      const r: MediaUpload = await upload.mutateAsync({ blob, filename });
      onChange({ url: r.url, sha256: r.sha256 });
    } catch (e) {
      setError(errorLine(e));
    }
  };

  const pick = (file: File | undefined) => {
    if (!file) return;
    const why = checkImageFile(file);
    if (why) {
      setError(why);
      return;
    }
    setError(null);
    if (file.type === 'image/gif') void send(file, file.name || 'coin.gif');
    else setCropping(file);
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setOver(false);
    pick(e.dataTransfer.files[0]);
  };

  return (
    <div className="grid gap-2">
      <div className="flex items-center justify-between">
        <label htmlFor={`${id}-file`} className="dg-field__label">
          Image
        </label>
        <span className="mark">1:1 · PNG JPEG WEBP GIF</span>
      </div>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        className={cn(
          'pump-drop flex items-center gap-4 border border-dashed p-card transition-colors',
          over ? 'border-chem bg-chem-soft' : 'border-line-strong bg-mud-900',
        )}
      >
        <span className="pump-card__avatar">
          <TokenAvatar src={value?.url ?? null} seed={seed} alt="Coin image preview" size={80} />
        </span>
        <div className="grid min-w-0 flex-1 gap-2">
          <p className="m-0 text-14 text-bone-dim">
            {value ? 'Image uploaded.' : 'Drop an image here or pick a file.'}
            {!ready && !value && (
              <span className="block text-13 text-bone-faint">
                Uploading asks your wallet to sign in once (a message, no gas).
              </span>
            )}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              icon={<ImagePlus size={16} strokeWidth={1.5} />}
              loading={upload.isPending}
              onClick={() => input.current?.click()}
            >
              {value ? 'Replace' : 'Choose image'}
            </Button>
            {value && (
              <Button
                size="sm"
                variant="ghost"
                icon={<Trash2 size={16} strokeWidth={1.5} />}
                onClick={() => onChange(null)}
              >
                Remove
              </Button>
            )}
          </div>
        </div>
        <input
          ref={input}
          id={`${id}-file`}
          type="file"
          accept={ACCEPTED_TYPES.join(',')}
          className="sr-only"
          onChange={(e) => {
            pick(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </div>
      {upload.isPending && (
        <span className="flex items-center gap-2 text-13 text-bone-dim" role="status">
          <LiveDot status="reconnecting" size="sm" />
          Uploading…
        </span>
      )}
      {error && (
        <p role="alert" className="dg-field__error m-0">
          {error}
        </p>
      )}
      {value && schemeError && (
        <p role="status" className="m-0 border border-wait p-2 text-13 text-wait">
          {schemeError}. This network&apos;s media host is not an allowed image link, so the coin
          deploys without an on-chain image.
        </p>
      )}
      <CropModal
        file={cropping}
        onCancel={() => setCropping(null)}
        onDone={(blob) => {
          setCropping(null);
          void send(blob, blob.type === 'image/jpeg' ? 'coin.jpg' : 'coin.png');
        }}
      />
    </div>
  );
}
