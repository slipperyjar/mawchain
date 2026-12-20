/**
 * Token profile editor (P12 §4): banner (1500×500) and up to 6 links. Only the creator or the
 * metadata admin sees it; the API checks the session address again and answers 403 otherwise.
 */
import { useEffect, useMemo, useState } from 'react';
import { ImagePlus, Plus, Trash2 } from 'lucide-react';
import { useSession } from '@degen/react';
import { ApiError } from '@degen/sdk/errors';
import type { TokenProfile } from '@degen/types';
import { Button, IconButton, Input, Modal, safeHttpUrl, toast } from '@degen/ui';
import { useSaveProfile, useUploadBanner } from '../../data/token';
import { errorText } from '../../lib/errors';
import {
  BANNER_SIZE,
  BANNER_TYPES,
  MAX_LINK_LABEL,
  MAX_LINK_URL,
  MAX_PROFILE_LINKS,
  bannerMaxBytes,
  checkLinks,
  type LinkDraft,
} from '../../lib/profile';

/** Client-side banner check (the server re-encodes and re-checks magic bytes). */
export function bannerFileError(f: { type: string; size: number }): string | null {
  if (!(BANNER_TYPES as readonly string[]).includes(f.type)) return 'Use PNG, JPEG, WebP or GIF';
  const max = bannerMaxBytes(f.type);
  if (f.size > max) return `Image is larger than ${max / 1024 / 1024} MB`;
  return null;
}

function draftsOf(p: TokenProfile | null | undefined): LinkDraft[] {
  const rows = (p?.links ?? []).slice(0, MAX_PROFILE_LINKS).map((l) => ({ ...l }));
  return rows.length ? rows : [{ label: '', url: '' }];
}

export function ProfileEditor({
  ta,
  symbol,
  profile,
  open,
  onClose,
}: {
  ta: string;
  symbol: string;
  profile: TokenProfile | null | undefined;
  open: boolean;
  onClose: () => void;
}) {
  const s = useSession();
  const save = useSaveProfile(ta);
  const upload = useUploadBanner();
  const [rows, setRows] = useState<LinkDraft[]>(() => draftsOf(profile));
  const [banner, setBanner] = useState<string | null>(profile?.banner ?? null);
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [tried, setTried] = useState(false);

  useEffect(() => {
    if (!open) return;
    setRows(draftsOf(profile));
    setBanner(profile?.banner ?? null);
    setFile(null);
    setFileError(null);
    setTried(false);
  }, [open, profile]);

  const preview = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );

  const check = checkLinks(rows);
  const signedIn = s.isSignedIn && s.matchesWallet;
  const busy = save.isPending || upload.isPending;
  const shownBanner = preview ?? safeHttpUrl(banner);

  const submit = async () => {
    setTried(true);
    if (!check.ok || fileError) return;
    try {
      let url = banner;
      if (file) url = (await upload.mutateAsync(file)).url;
      await save.mutateAsync({ banner: url, links: check.links });
      toast.success('Profile saved');
      onClose();
    } catch (e) {
      toast.error(
        e instanceof ApiError && e.status === 403
          ? 'Only the creator or the metadata admin can edit this profile'
          : errorText(e),
      );
    }
  };

  const setRow = (i: number, patch: Partial<LinkDraft>) =>
    setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      eyebrow="[ PROFILE ]"
      title={`Edit ${symbol} profile`}
      description="Banner and links show on the token page here and in other apps."
      dismissible={!busy}
      footer={
        signedIn ? (
          <Button variant="primary" block loading={busy} onClick={() => void submit()}>
            Save profile
          </Button>
        ) : (
          <Button
            variant="primary"
            block
            loading={s.isSigningIn}
            disabled={!s.canSignIn}
            onClick={() => void s.signIn().catch((e: unknown) => toast.error(errorText(e)))}
          >
            Sign in to save
          </Button>
        )
      }
    >
      <div className="grid gap-4">
        <section className="grid gap-2" aria-label="Banner">
          <div className="flex items-center justify-between">
            <span className="mark">
              Banner · {BANNER_SIZE.width}×{BANNER_SIZE.height}
            </span>
            {shownBanner && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setFile(null);
                  setBanner(null);
                  setFileError(null);
                }}
              >
                Remove
              </Button>
            )}
          </div>
          {shownBanner ? (
            <img className="token-banner" src={shownBanner} alt="" referrerPolicy="no-referrer" />
          ) : (
            <div className="token-banner grid place-items-center text-13 text-bone-faint">
              No banner
            </div>
          )}
          <label className="dg-btn dg-btn--secondary dg-btn--sm w-fit cursor-pointer">
            <span className="dg-btn__content">
              <span className="dg-btn__icon">
                <ImagePlus size={15} strokeWidth={1.5} />
              </span>
              <span className="dg-btn__label">Upload image</span>
            </span>
            <input
              type="file"
              accept={BANNER_TYPES.join(',')}
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0] ?? null;
                e.target.value = '';
                if (!f) return;
                const err = bannerFileError(f);
                setFileError(err);
                setFile(err ? null : f);
              }}
            />
          </label>
          {fileError && <p className="m-0 text-12 text-down">{fileError}</p>}
          <p className="m-0 text-12 text-bone-faint">
            Shown at 3:1. The server converts it to WebP, strips metadata and keeps up to 1500 px.
          </p>
        </section>
        <section className="grid gap-2" aria-label="Links">
          <span className="mark">Links · up to {MAX_PROFILE_LINKS}</span>
          {rows.map((r, i) => (
            <div key={i} className="grid grid-cols-[1fr_2fr_auto] items-start gap-2">
              <Input
                label={`Link ${i + 1} label`}
                hideLabel
                placeholder="Label"
                maxLength={MAX_LINK_LABEL}
                value={r.label}
                onChange={(e) => setRow(i, { label: e.target.value })}
              />
              <Input
                label={`Link ${i + 1} URL`}
                hideLabel
                placeholder="https://"
                inputMode="url"
                maxLength={MAX_LINK_URL}
                value={r.url}
                onChange={(e) => setRow(i, { url: e.target.value })}
                error={tried ? (check.errors[i] ?? undefined) : undefined}
              />
              <IconButton
                label={`Remove link ${i + 1}`}
                onClick={() =>
                  setRows((all) => {
                    const next = all.filter((_, j) => j !== i);
                    return next.length ? next : [{ label: '', url: '' }];
                  })
                }
              >
                <Trash2 size={15} strokeWidth={1.5} />
              </IconButton>
            </div>
          ))}
          {rows.length < MAX_PROFILE_LINKS && (
            <Button
              size="sm"
              variant="ghost"
              icon={<Plus size={15} strokeWidth={1.5} />}
              onClick={() => setRows((r) => [...r, { label: '', url: '' }])}
              className="w-fit"
            >
              Add link
            </Button>
          )}
        </section>
      </div>
    </Modal>
  );
}
