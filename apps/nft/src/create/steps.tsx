/**
 * Wizard steps 1, 2 and 4 (P15 §4): collection details, assets (upload up to 1,000 images from a
 * zip or a drop, with traits from a CSV or from file names, or a custom base URI), and the reveal
 * mode. Every field is untrusted text and is cleaned again by the chain and the media service.
 */
import { DENOM } from '@degen/config';
import { parseAccountInput } from '@degen/sdk';
import {
  AddressInput,
  Badge,
  Button,
  Input,
  SegmentedControl,
  Switch,
  Textarea,
  cleanText,
  cn,
} from '@degen/ui';
import { FileArchive, ImagePlus, Upload } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { isArtName, MAX_ITEMS, orderArt, readZip, type ArtFile } from '../lib/assets';
import { baseUriIssue } from '../lib/reveal';
import { parseTraitsCsv, traitsFor, traitSummary, type TraitsCsv } from '../lib/traits';
import { itemName, type WizardItem, type WizardState } from './state';

type Patch = (p: Partial<WizardState>) => void;

/** Local preview of a picked file (object URL, revoked on change). */
function useObjectUrl(file: Blob | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!file) {
      setUrl(null);
      return;
    }
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  return url;
}

function LocalImage({
  file,
  alt,
  className,
}: {
  file: Blob | null;
  alt: string;
  className?: string;
}) {
  const url = useObjectUrl(file);
  return (
    <div className={cn('relative aspect-square overflow-hidden bg-mud-900', className)}>
      {url ? (
        <img src={url} alt={alt} className="absolute inset-0 h-full w-full object-cover" />
      ) : (
        <div className="crosses absolute inset-0 grid place-items-center">
          <span className="nft-pill">No image</span>
        </div>
      )}
    </div>
  );
}

function FilePick({
  label,
  accept,
  file,
  onPick,
}: {
  label: string;
  accept: string;
  file: File | null;
  onPick: (f: File | null) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className="grid grid-cols-[96px_1fr] items-center gap-3">
      <LocalImage file={file} alt="" className="nft-frame" />
      <div className="grid gap-1">
        <span className="text-14 text-bone">{label}</span>
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="secondary"
            icon={<ImagePlus size={14} />}
            onClick={() => ref.current?.click()}
          >
            {file ? 'Replace' : 'Choose image'}
          </Button>
          {file && (
            <Button size="sm" variant="ghost" onClick={() => onPick(null)}>
              Remove
            </Button>
          )}
        </div>
        <span className="text-12 text-bone-faint">PNG, JPEG, WebP or GIF up to 2 MB.</span>
      </div>
      <input
        ref={ref}
        type="file"
        accept={accept}
        className="dg-sr-only"
        onChange={(e) => {
          onPick(e.target.files?.[0] ?? null);
          e.target.value = '';
        }}
      />
    </div>
  );
}

export function StepCollection({
  s,
  patch,
  me,
}: {
  s: WizardState;
  patch: Patch;
  me: string | null;
}) {
  return (
    <div className="grid gap-4">
      <div className="grid gap-4 md:grid-cols-2">
        <Input
          label="Name"
          maxLength={64}
          value={s.name}
          onChange={(e) => patch({ name: e.target.value })}
        />
        <Input
          label="Symbol"
          mono
          maxLength={10}
          value={s.symbol}
          onChange={(e) =>
            patch({
              symbol: e.target.value
                .toUpperCase()
                .replace(/[^A-Z0-9]/g, '')
                .slice(0, 10),
            })
          }
          hint="1–10 capital letters or digits"
        />
      </div>
      <Textarea
        label="Description"
        rows={4}
        maxLength={1000}
        value={s.description}
        onChange={(e) => patch({ description: e.target.value })}
        hint={`${s.description.length} / 1000`}
      />
      <FilePick
        label="Collection avatar"
        accept="image/png,image/jpeg,image/webp,image/gif"
        file={s.avatar}
        onPick={(avatar) => patch({ avatar })}
      />
      <div className="grid gap-4 md:grid-cols-2">
        <Input
          label="Royalty"
          mono
          inputMode="decimal"
          value={s.royalty}
          onChange={(e) =>
            patch({
              royalty: e.target.value
                .replace(',', '.')
                .replace(/[^\d.]/g, '')
                .slice(0, 5),
            })
          }
          suffix="%"
          hint="0–10% of every secondary sale"
        />
        <AddressInput
          label="Royalty recipient"
          parse={parseAccountInput}
          placeholder="Your wallet"
          value={s.royaltyRecipient}
          onValueChange={(royaltyRecipient) => patch({ royaltyRecipient })}
          hint={me ? 'Empty: your wallet. maw1… or an emoji address.' : 'Empty: your wallet'}
        />
      </div>
      <div className="nft-line grid gap-2 p-3">
        <Switch
          label="Transferable"
          checked={s.transferable}
          onChange={(transferable) => patch({ transferable })}
        />
        <p className="m-0 text-13 text-bone-faint">
          {s.transferable
            ? 'Holders can send, list and sell their NFTs.'
            : 'Soulbound: NFTs stay with the wallet that minted them. They cannot be sent, listed or offered on. Use it for badges.'}
        </p>
        <Switch
          label="Admin mint"
          checked={s.adminMint}
          onChange={(adminMint) => patch({ adminMint })}
        />
        <p className="m-0 text-13 text-bone-faint">
          Lets you mint for free to up to 100 wallets per tx (airdrops). Holders can see this
          setting.
        </p>
      </div>
    </div>
  );
}

function buildItems(art: ArtFile[], csv: TraitsCsv | null): WizardItem[] {
  return art.slice(0, MAX_ITEMS).map((file, i) => {
    const t = traitsFor(csv, file.name, i + 1);
    return { file, name: t.name, attributes: t.attributes };
  });
}

export function StepAssets({ s, patch }: { s: WizardState; patch: Patch }) {
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [art, setArt] = useState<ArtFile[]>(() => s.items.map((i) => i.file));
  const pickRef = useRef<HTMLInputElement>(null);
  const csvRef = useRef<HTMLInputElement>(null);

  const apply = (files: ArtFile[], csv: TraitsCsv | null) => {
    setArt(files);
    patch({ items: buildItems(files, csv), traits: csv });
  };

  const ingest = async (list: FileList | File[]) => {
    setBusy(true);
    setNote(null);
    try {
      const files = [...list];
      let collected: ArtFile[] = [];
      let csv: TraitsCsv | null = s.traits;
      let skipped = 0;
      for (const f of files) {
        if (/\.zip$/i.test(f.name) || f.type === 'application/zip') {
          const z = await readZip(f);
          collected = collected.concat(z.art);
          skipped += z.skipped;
          if (z.csv) csv = parseTraitsCsv(z.csv);
        } else if (/\.csv$/i.test(f.name)) {
          csv = parseTraitsCsv(await f.text());
        } else if (isArtName(f.name)) {
          collected.push({ name: f.name, blob: f });
        } else skipped++;
      }
      const ordered = orderArt(collected.length ? collected : art);
      if (ordered.length > MAX_ITEMS)
        setNote(`${ordered.length} images found: only the first ${MAX_ITEMS} are used.`);
      else if (skipped) setNote(`${skipped} files skipped (not images).`);
      apply(ordered.slice(0, MAX_ITEMS), csv);
    } catch (e) {
      setNote(e instanceof Error ? e.message : 'Could not read the files');
    } finally {
      setBusy(false);
    }
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    if (e.dataTransfer.files.length) void ingest(e.dataTransfer.files);
  };

  const summary = useMemo(() => traitSummary(s.items), [s.items]);
  const uriIssue = s.customBaseUri ? baseUriIssue(s.customBaseUri) : null;

  return (
    <div className="grid gap-4">
      <SegmentedControl
        label="Assets source"
        value={s.assetMode}
        onChange={(assetMode) => patch({ assetMode })}
        options={[
          { value: 'upload', label: 'Upload art' },
          { value: 'uri', label: 'Custom base URI' },
        ]}
      />
      {s.assetMode === 'upload' ? (
        <>
          <div
            className="nft-drop grid place-items-center gap-2 p-8 text-center"
            data-over={over}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={onDrop}
          >
            <FileArchive size={28} strokeWidth={1.5} className="text-bone-faint" aria-hidden />
            <p className="m-0 text-14 text-bone">Drop a zip or up to 1,000 images</p>
            <p className="m-0 text-12 text-bone-faint">
              Item n is the n-th file by name (1.png, 2.png … 10.png). SVG is rasterized in your
              browser.
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              <Button
                size="sm"
                variant="secondary"
                loading={busy}
                icon={<Upload size={14} />}
                onClick={() => pickRef.current?.click()}
              >
                Choose files
              </Button>
              <Button size="sm" variant="ghost" onClick={() => csvRef.current?.click()}>
                {s.traits ? 'Replace traits CSV' : 'Add traits CSV'}
              </Button>
            </div>
            <input
              ref={pickRef}
              type="file"
              multiple
              accept=".zip,image/png,image/jpeg,image/webp,image/gif,image/svg+xml,image/avif"
              className="dg-sr-only"
              onChange={(e) => {
                if (e.target.files?.length) void ingest(e.target.files);
                e.target.value = '';
              }}
            />
            <input
              ref={csvRef}
              type="file"
              accept=".csv,text/csv"
              className="dg-sr-only"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) apply(art, parseTraitsCsv(await f.text()));
              }}
            />
          </div>
          <p className="m-0 text-12 text-bone-faint">
            Traits: a CSV with a <code>file</code> or <code>id</code> column, an optional{' '}
            <code>name</code>, and one column per trait. Without a CSV, file names like{' '}
            <code>001_Background=Blue_Fur=Ice.png</code> give the traits.
          </p>
          {note && <p className="m-0 text-13 text-wait">{note}</p>}
          {s.traits?.errors.length ? (
            <p role="alert" className="m-0 text-13 text-down">
              {s.traits.errors.slice(0, 3).join('; ')}
            </p>
          ) : null}
          {s.items.length > 0 && (
            <>
              <p className="m-0 text-13 text-bone-dim">
                {s.items.length} {s.items.length === 1 ? 'item' : 'items'} · {summary.length}{' '}
                {summary.length === 1 ? 'trait type' : 'trait types'}
              </p>
              <ul className="m-0 grid list-none grid-cols-3 gap-2 p-0 sm:grid-cols-4 md:grid-cols-6">
                {s.items.slice(0, 24).map((it, i) => (
                  <li key={it.file.name} className="grid gap-1">
                    <LocalImage
                      file={it.file.blob}
                      alt={itemName(s.name, it, i + 1)}
                      className="nft-thumb border border-line"
                    />
                    <span className="truncate text-12 text-bone">
                      {itemName(s.name, it, i + 1)}
                    </span>
                    <span className="font-mono text-12 text-bone-faint">#{i + 1}</span>
                  </li>
                ))}
              </ul>
              {summary.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {summary.slice(0, 12).map((t) => (
                    <Badge key={t.type} tone="olive">
                      {cleanText(t.type, 24)} · {t.values.length}
                    </Badge>
                  ))}
                </div>
              )}
            </>
          )}
        </>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          <Input
            label="Base URI"
            mono
            placeholder="ipfs://<cid>/ or https://…/"
            value={s.customBaseUri}
            onChange={(e) => patch({ customBaseUri: e.target.value.trim() })}
            error={uriIssue ?? undefined}
            hint={
              s.reveal === 'later'
                ? 'Optional now: you can reveal later'
                : 'Item n reads {base URI}n.json'
            }
          />
          <Input
            label="Max supply"
            mono
            inputMode="numeric"
            value={s.customSupply}
            onChange={(e) => patch({ customSupply: e.target.value.replace(/\D/g, '').slice(0, 6) })}
            hint="1–100,000"
          />
        </div>
      )}
    </div>
  );
}

export function StepReveal({ s, patch }: { s: WizardState; patch: Patch }) {
  return (
    <div className="grid gap-4">
      <SegmentedControl
        label="Reveal"
        value={s.reveal}
        onChange={(reveal) => patch({ reveal })}
        options={[
          { value: 'now', label: 'Reveal now' },
          { value: 'later', label: 'Reveal later' },
        ]}
      />
      <p className="m-0 text-14 text-bone-dim">
        {s.reveal === 'now'
          ? 'Minters see their art right away.'
          : 'Every item shows the placeholder until you press Reveal in the creator tools. The art folder is published now at an unlisted address (anyone with the link can open it) and kept in this browser for that moment.'}
      </p>
      {s.reveal === 'later' && (
        <FilePick
          label="Placeholder image"
          accept="image/png,image/jpeg,image/webp,image/gif"
          file={s.placeholder}
          onPick={(placeholder) => patch({ placeholder })}
        />
      )}
      <p className="m-0 text-12 text-bone-faint">
        Prices are in {DENOM.display}. Nothing here has monetary value on the testnet.
      </p>
    </div>
  );
}
