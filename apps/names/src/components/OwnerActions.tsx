/**
 * Owner actions on `/$name` (P16 §3): Renew, Transfer (resolve + confirm the address), Set or
 * remove primary, Edit records (avatar from the owner's own NFTs; x, telegram, website, text).
 * During grace the owner can only renew (01 §9).
 */
import { BECH32 } from '@degen/config';
import { useDegen, useDebounced, useWallet } from '@degen/react';
import { msgs } from '@degen/sdk';
import {
  TLD,
  ValidationError,
  formatName,
  parseRecipient,
  toEmojiAddress,
  type Recipient,
} from '@degen/sdk/core';
import type { NftItem } from '@degen/types';
import {
  Button,
  Checkbox,
  EmojiAddress,
  EmptyState,
  Input,
  Modal,
  Skeleton,
  Textarea,
  TokenAvatar,
  cleanText,
  links,
} from '@degen/ui';
import { useQuery } from '@tanstack/react-query';
import { ArrowRightLeft, Pencil, RefreshCw, Star, StarOff } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  NameStatus,
  useInvalidateNames,
  useNamesParams,
  usePrice,
  useWalletNfts,
  type NameView,
} from '../lib/queries.ts';
import {
  RECORD_KEYS,
  TEXT_MAX,
  avatarRef,
  normalizeRecords,
  parseAvatar,
  toRecordsInput,
  validateRecords,
  type RecordKey,
  type RecordsInput,
} from '../lib/records.ts';
import { dateText } from '../lib/time.ts';
import { useNamesTx } from '../lib/tx.ts';
import { Degen, YearsPicker } from './bits.tsx';

type Dialog = 'renew' | 'transfer' | 'records' | null;

export function OwnerActions({ view }: { view: NameView }) {
  const [open, setOpen] = useState<Dialog>(null);
  const tx = useNamesTx();
  const invalidate = useInvalidateNames();
  const grace = view.status === NameStatus.NAME_STATUS_GRACE;

  const togglePrimary = async () => {
    const name = view.primary ? '' : view.name;
    const r = await tx.run(
      [msgs.names.setPrimary({ owner: view.owner, name })],
      view.primary ? 'Remove primary name' : `Set ${formatName(view.name)} as primary`,
    );
    if (r) invalidate({ names: [view.name], addresses: [view.owner] });
  };

  return (
    <section className="nm-actions" aria-label="Owner actions">
      <Button
        variant="primary"
        icon={<RefreshCw size={15} strokeWidth={1.5} />}
        onClick={() => setOpen('renew')}
      >
        Renew
      </Button>
      <Button
        icon={
          view.primary ? (
            <StarOff size={15} strokeWidth={1.5} />
          ) : (
            <Star size={15} strokeWidth={1.5} />
          )
        }
        onClick={() => void togglePrimary()}
        loading={tx.isBusy}
        disabled={grace}
        title={grace ? 'Renew the name first' : undefined}
      >
        {view.primary ? 'Remove primary' : 'Set primary'}
      </Button>
      <Button
        icon={<Pencil size={15} strokeWidth={1.5} />}
        onClick={() => setOpen('records')}
        disabled={grace}
        title={grace ? 'Renew the name first' : undefined}
      >
        Edit records
      </Button>
      <Button
        icon={<ArrowRightLeft size={15} strokeWidth={1.5} />}
        onClick={() => setOpen('transfer')}
        disabled={grace}
        title={grace ? 'Renew the name first' : undefined}
      >
        Transfer
      </Button>
      {grace && (
        <p className="nm-fine">
          In grace: renew to keep the name. Other actions need an active name.
        </p>
      )}
      <RenewDialog view={view} open={open === 'renew'} onClose={() => setOpen(null)} />
      <TransferDialog view={view} open={open === 'transfer'} onClose={() => setOpen(null)} />
      <RecordsDialog view={view} open={open === 'records'} onClose={() => setOpen(null)} />
    </section>
  );
}

// ------------------------------------------------------------------ renew

function RenewDialog({
  view,
  open,
  onClose,
}: {
  view: NameView;
  open: boolean;
  onClose: () => void;
}) {
  const wallet = useWallet();
  const params = useNamesParams();
  const [years, setYears] = useState(1);
  const price = usePrice(open ? view.name : null, years);
  const tx = useNamesTx();
  const invalidate = useInvalidateNames();
  const newExpiry = view.expiresAt + years * 365 * 86_400_000;

  const renew = async () => {
    if (!wallet.address) return;
    const r = await tx.run(
      [msgs.names.renew({ payer: wallet.address, name: view.name, years })],
      `Renew ${formatName(view.name)}`,
    );
    if (r) {
      invalidate({ names: [view.name], addresses: [view.owner] });
      onClose();
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      dismissible={!tx.isBusy}
      eyebrow="Renew"
      title={`Renew ${formatName(view.name)}`}
      description={`Adds whole years to the current term (ends ${dateText(view.expiresAt)}).`}
      footer={
        <Button
          variant="primary"
          block
          onClick={() => void renew()}
          loading={tx.isBusy}
          disabled={!price.data}
        >
          Renew for {years} year{years === 1 ? '' : 's'}
        </Button>
      }
    >
      <div className="nm-dialog">
        <YearsPicker value={years} onChange={setYears} maxYears={params.data?.maxYears} />
        <dl className="nm-kv">
          <div>
            <dt>Price</dt>
            <dd>
              {price.data ? (
                <Degen value={price.data.price?.amount ?? null} />
              ) : (
                <Skeleton width={100} />
              )}
            </dd>
          </div>
          <div>
            <dt>New expiry</dt>
            <dd className="dg-mono">{dateText(newExpiry)}</dd>
          </div>
        </dl>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ transfer

function TransferDialog({
  view,
  open,
  onClose,
}: {
  view: NameView;
  open: boolean;
  onClose: () => void;
}) {
  const { names } = useDegen();
  const [input, setInput] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [debounced, typing] = useDebounced(input.trim(), 300);
  const tx = useNamesTx();
  const invalidate = useInvalidateNames();

  useEffect(() => {
    if (!open) {
      setInput('');
      setConfirmed(false);
    }
  }, [open]);

  const target = useQuery({
    queryKey: ['names', 'recipient', debounced],
    enabled: open && debounced.length > 0,
    retry: false,
    queryFn: async (): Promise<{ ok: Recipient } | { error: string }> => {
      try {
        const r = await parseRecipient(debounced, names);
        if (r.address === view.owner) return { error: 'That is you. Pick another wallet.' };
        return { ok: r };
      } catch (e) {
        return {
          error:
            e instanceof ValidationError || e instanceof Error ? e.message : 'Invalid recipient',
        };
      }
    },
  });
  const recipient = target.data && 'ok' in target.data ? target.data.ok : null;
  const error = target.data && 'error' in target.data ? cleanText(target.data.error, 120) : null;

  const transfer = async () => {
    if (!recipient) return;
    const r = await tx.run(
      [msgs.names.transfer({ owner: view.owner, name: view.name, to: recipient.address })],
      `Transfer ${formatName(view.name)}`,
    );
    if (r) {
      invalidate({ names: [view.name], addresses: [view.owner, recipient.address] });
      onClose();
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      dismissible={!tx.isBusy}
      eyebrow="Transfer"
      title={`Give ${formatName(view.name)} away`}
      description="The new owner gets the name with empty records. Your primary name is removed if it was this one."
      footer={
        <Button
          variant="primary"
          block
          onClick={() => void transfer()}
          loading={tx.isBusy}
          disabled={!recipient || !confirmed || typing}
        >
          Transfer name
        </Button>
      }
    >
      <div className="nm-dialog">
        <Input
          label="Recipient"
          placeholder={`${BECH32.accAddr}1…, name${TLD} or an emoji address`}
          value={input}
          onChange={(e) => {
            setInput(e.target.value.slice(0, 128));
            setConfirmed(false);
          }}
          autoComplete="off"
          spellCheck={false}
          mono
          error={error ?? undefined}
          hint="A wallet address, an emoji address or a registered name. Token addresses are refused."
        />
        {target.isFetching && <Skeleton height={40} />}
        {recipient && (
          <div className="nm-recipient" data-testid="transfer-recipient">
            <span className="nm-recipient__label">Sends to</span>
            {recipient.kind === 'name' && (
              <p className="nm-recipient__name">{formatName(recipient.name)}</p>
            )}
            <p className="nm-recipient__addr dg-mono">{recipient.address}</p>
            <EmojiAddress emoji={toEmojiAddress(recipient.address)} copy={false} />
            <a
              href={links().scan.address(recipient.address)}
              className="nm-link"
              target="_blank"
              rel="noopener noreferrer"
            >
              Open in explorer
            </a>
          </div>
        )}
        <Checkbox
          checked={confirmed}
          onChange={setConfirmed}
          disabled={!recipient}
          label="I checked the full address. A transfer cannot be undone."
        />
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ records

const LABELS: Record<
  Exclude<RecordKey, 'avatar' | 'text'>,
  { label: string; placeholder: string }
> = {
  x: { label: 'X', placeholder: 'https://x.com/handle' },
  telegram: { label: 'Telegram', placeholder: 'https://t.me/handle' },
  website: { label: 'Website', placeholder: 'https://example.com' },
};

function AvatarPicker({
  owner,
  value,
  onChange,
  enabled,
}: {
  owner: string;
  value: string;
  onChange: (ref: string) => void;
  enabled: boolean;
}) {
  const nfts = useWalletNfts(owner, enabled);
  const items: NftItem[] = nfts.data?.items ?? [];
  const current = parseAvatar(value);
  if (nfts.isLoading) return <Skeleton height={88} />;
  return (
    <fieldset className="nm-avatars">
      <legend className="nm-avatars__legend">Avatar from your NFTs</legend>
      {items.length === 0 ? (
        <EmptyState
          compact
          phrase="No NFTs in this wallet."
          hint={
            <a href={links().nft.home()} className="nm-link">
              Find one on the market
            </a>
          }
        />
      ) : (
        <div className="nm-avatars__grid" role="radiogroup" aria-label="Avatar NFT">
          <button
            type="button"
            role="radio"
            aria-checked={value === ''}
            className="nm-avatars__item nm-avatars__item--none"
            onClick={() => onChange('')}
          >
            <span>None</span>
          </button>
          {items.map((n) => {
            const ref = avatarRef(n.collection, n.id);
            const on = current?.collection === n.collection && current.id === n.id;
            return (
              <button
                key={ref}
                type="button"
                role="radio"
                aria-checked={on}
                className="nm-avatars__item"
                data-avatar={ref}
                onClick={() => onChange(ref)}
                title={cleanText(n.name, 60)}
              >
                <TokenAvatar src={n.image} seed={ref} size={56} alt="" />
                <span className="nm-avatars__label">{cleanText(n.name, 18)}</span>
              </button>
            );
          })}
        </div>
      )}
      {value && !items.some((n) => avatarRef(n.collection, n.id) === value) && !nfts.isLoading && (
        <p className="nm-fine">
          The current avatar NFT is not in this wallet any more, so it is hidden.
        </p>
      )}
    </fieldset>
  );
}

function RecordsDialog({
  view,
  open,
  onClose,
}: {
  view: NameView;
  open: boolean;
  onClose: () => void;
}) {
  const initial = useMemo(() => toRecordsInput(view.records), [view.records]);
  const [form, setForm] = useState<RecordsInput>(initial);
  const tx = useNamesTx();
  const invalidate = useInvalidateNames();

  useEffect(() => {
    if (open) setForm(initial);
  }, [open, initial]);

  const errors = validateRecords(view.owner, view.name, form);
  const changed = RECORD_KEYS.some(
    (k) => normalizeRecords(form)[k] !== normalizeRecords(initial)[k],
  );
  const set = (k: RecordKey) => (v: string) => setForm((f) => ({ ...f, [k]: v }));

  const save = async () => {
    const records = normalizeRecords(form);
    const r = await tx.run(
      [msgs.names.setRecords({ owner: view.owner, name: view.name, records })],
      `Update ${formatName(view.name)}`,
    );
    if (r) {
      invalidate({ names: [view.name], addresses: [view.owner] });
      onClose();
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      dismissible={!tx.isBusy}
      size="lg"
      eyebrow="Records"
      title={`Records of ${formatName(view.name)}`}
      description="Records are public and replaced as a whole. Leave a field empty to clear it."
      footer={
        <Button
          variant="primary"
          block
          onClick={() => void save()}
          loading={tx.isBusy}
          disabled={!changed || Object.keys(errors).length > 0}
        >
          Save records
        </Button>
      }
    >
      <div className="nm-dialog">
        <AvatarPicker
          owner={view.owner}
          value={form.avatar}
          onChange={set('avatar')}
          enabled={open}
        />
        {(Object.keys(LABELS) as Array<keyof typeof LABELS>).map((k) => (
          <Input
            key={k}
            label={LABELS[k].label}
            placeholder={LABELS[k].placeholder}
            value={form[k]}
            onChange={(e) => set(k)(e.target.value.slice(0, 256))}
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            error={errors[k]}
          />
        ))}
        <Textarea
          label="Text"
          value={form.text}
          onChange={(e) => set('text')(e.target.value)}
          maxLength={TEXT_MAX}
          showCount
          rows={3}
          error={errors.text}
        />
      </div>
    </Modal>
  );
}
