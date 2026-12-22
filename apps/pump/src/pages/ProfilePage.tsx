/**
 * Profile (P11 §1): `.degen` name, linked X, the `maw1…` address with its emoji form (02 §8.1),
 * created coins, held coins (portfolio), replies across coins (`/comments?author=`), and editing
 * your own display name, bio and avatar (media upload). Profile text is untrusted and rendered as
 * plain text. `/profile/<emoji address>` opens the same page under the canonical `maw1…` URL.
 */
import { DENOM } from '@degen/config';
import { useDegen, usePortfolio, useWallet } from '@degen/react';
import {
  ApiError,
  fromEmojiAddress,
  isAddress,
  looksLikeEmojiAddress,
  toEmojiAddress,
} from '@degen/sdk';
import type { Address, Comment, Position, Profile } from '@degen/types';
import {
  Amount,
  Button,
  Compact,
  CopyButton,
  EmojiAddress,
  EmptyState,
  Eyebrow,
  ErrorState,
  Input,
  Modal,
  GlassCard,
  Skeleton,
  Tabs,
  Textarea,
  TimeAgo,
  TokenAvatar,
  cleanMultiline,
  cleanText,
  displayName,
  shortAddress,
} from '@degen/ui';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from '@tanstack/react-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { LinkButton } from '../components/LinkButton';
import { TokenCard } from '../components/TokenCard';
import { useEnsureSession, useMediaUpload } from '../hooks/useMediaUpload';
import { checkImageFile, ACCEPTED_TYPES } from '../lib/crop';
import { errorLine } from '../lib/errors';
import { charCount } from '../lib/validate';
import { NotFoundPage } from './NotFoundPage';

type ProfileTab = 'created' | 'held' | 'replies';
const DISPLAY_NAME_MAX = 32;
const BIO_MAX = 280;
const profileKey = (addr: string) => ['pump', 'profile', addr] as const;

function useProfile(addr: Address | null) {
  const { api } = useDegen();
  return useQuery({
    queryKey: profileKey(addr ?? ''),
    queryFn: ({ signal }) => api.profile(addr as Address, signal),
    enabled: !!addr,
  });
}

function useCreated(addr: Address | null) {
  const { api } = useDegen();
  return useQuery({
    queryKey: ['pump', 'created', addr ?? ''],
    queryFn: ({ signal }) => api.created(addr as Address, signal),
    enabled: !!addr,
  });
}

function useReplies(addr: Address | null) {
  const { api } = useDegen();
  const q = useInfiniteQuery({
    queryKey: ['pump', 'replies', addr ?? ''],
    queryFn: ({ pageParam, signal }) =>
      api.commentsByAuthor(addr as Address, { cursor: pageParam, limit: 30 }, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
    enabled: !!addr,
  });
  const items = useMemo(() => (q.data?.pages ?? []).flatMap((p) => p.items), [q.data]);
  return { ...q, items };
}

function HeldRow({ p }: { p: Position }) {
  return (
    <li>
      <a
        href={`/t/${p.ta}`}
        className="flex items-center justify-between gap-3 border-b border-line py-3 no-underline"
      >
        <span className="flex min-w-0 items-center gap-3">
          <TokenAvatar src={p.image} seed={p.ta} alt={cleanText(p.symbol, 12)} size={32} />
          <span className="truncate font-mono text-14 text-bone">${cleanText(p.symbol, 12)}</span>
        </span>
        <span className="grid justify-items-end text-13">
          <Amount value={p.balance} decimals={p.decimals} symbol={null} />
          <Compact value={p.valueQuote} suffix={` ${DENOM.display}`} tone="dim" />
        </span>
      </a>
    </li>
  );
}

function ReplyRow({ c }: { c: Comment }) {
  const body = cleanMultiline(c.body);
  return (
    <li className="grid gap-1 border-b border-line py-3">
      <div className="flex items-center justify-between gap-2 text-13">
        <a href={`/t/${c.ta}`} className="font-mono">
          {shortAddress(c.ta)}
        </a>
        <TimeAgo ts={c.createdAt} className="text-bone-faint" suffix=" ago" />
      </div>
      <p className="m-0 whitespace-pre-line break-words text-14 text-bone-dim">
        {body || (c.imageUrl ? 'Image' : '')}
      </p>
    </li>
  );
}

function EditProfile({
  open,
  profile,
  onClose,
}: {
  open: boolean;
  profile: Profile;
  onClose: () => void;
}) {
  const { api } = useDegen();
  const qc = useQueryClient();
  const { ensure } = useEnsureSession();
  const { upload } = useMediaUpload();
  const [name, setName] = useState(profile.displayName ?? '');
  const [bio, setBio] = useState(profile.bio ?? '');
  const [avatar, setAvatar] = useState<string | null>(profile.avatar);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setName(profile.displayName ?? '');
    setBio(profile.bio ?? '');
    setAvatar(profile.avatar);
    setError(null);
  }, [open, profile]);

  const nameLen = charCount(cleanText(name, 64));
  const bioLen = charCount(cleanMultiline(bio));
  const invalid = nameLen > DISPLAY_NAME_MAX || bioLen > BIO_MAX;

  const pick = async (f: File | undefined) => {
    if (!f) return;
    const why = checkImageFile(f);
    if (why) {
      setError(why);
      return;
    }
    setError(null);
    try {
      const r = await upload.mutateAsync({ blob: f, filename: f.name || 'avatar' });
      setAvatar(r.url);
    } catch (e) {
      setError(errorLine(e));
    }
  };

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await ensure();
      const p = await api.putProfile({
        displayName: cleanText(name, 64) || null,
        bio: cleanMultiline(bio) || null,
        avatar,
      });
      qc.setQueryData(profileKey(profile.address), p);
      onClose();
    } catch (e) {
      setError(errorLine(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      eyebrow="Profile"
      title="Edit profile"
      dismissible={!busy}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void save()} loading={busy} disabled={invalid}>
            Save
          </Button>
        </div>
      }
    >
      <div className="grid gap-4">
        <div className="flex items-center gap-4">
          <TokenAvatar src={avatar} seed={profile.address} alt="Avatar" size={64} />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => file.current?.click()} loading={upload.isPending}>
              Upload avatar
            </Button>
            {avatar && (
              <Button size="sm" variant="ghost" onClick={() => setAvatar(null)}>
                Remove
              </Button>
            )}
          </div>
          <input
            ref={file}
            type="file"
            accept={ACCEPTED_TYPES.join(',')}
            className="sr-only"
            tabIndex={-1}
            aria-hidden
            onChange={(e) => {
              void pick(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </div>
        <Input
          label="Display name"
          aside={
            <span className="dg-mono">
              {nameLen}/{DISPLAY_NAME_MAX}
            </span>
          }
          value={name}
          onChange={(e) => setName(e.target.value)}
          error={nameLen > DISPLAY_NAME_MAX ? `Up to ${DISPLAY_NAME_MAX} characters` : undefined}
        />
        <Textarea
          label="Bio"
          rows={4}
          value={bio}
          onChange={(e) => setBio(e.target.value)}
          hint={`${bioLen}/${BIO_MAX}`}
          error={bioLen > BIO_MAX ? `Up to ${BIO_MAX} characters` : undefined}
        />
        {error && (
          <p role="alert" className="dg-field__error m-0">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}

/** The canonical `maw1…` address of an emoji address in the URL, or null. */
export function emojiRouteTarget(param: string): string | null {
  if (!looksLikeEmojiAddress(param)) return null;
  try {
    return fromEmojiAddress(param);
  } catch {
    return null;
  }
}

/** Emoji form of an account address; null when the SDK refuses it. */
function emojiOf(address: string): string | null {
  try {
    return toEmojiAddress(address);
  } catch {
    return null;
  }
}

export function ProfilePage() {
  const { addr } = useParams({ from: '/profile/$addr' });
  const navigate = useNavigate();
  const fromEmoji = useMemo(() => emojiRouteTarget(addr), [addr]);
  useEffect(() => {
    if (fromEmoji)
      void navigate({ to: '/profile/$addr', params: { addr: fromEmoji }, replace: true });
  }, [fromEmoji, navigate]);
  const valid = isAddress(addr);
  const address = valid ? (addr as Address) : null;
  const emoji = useMemo(() => (valid ? emojiOf(addr) : null), [valid, addr]);
  const wallet = useWallet();
  const profile = useProfile(address);
  const created = useCreated(address);
  const { portfolio, isLoading: heldLoading, error: heldError } = usePortfolio(address);
  const replies = useReplies(address);
  const [tab, setTab] = useState<ProfileTab>('created');
  const [editing, setEditing] = useState(false);
  const own = wallet.address !== null && wallet.address === address;

  if (fromEmoji) return null;
  if (!valid) return <NotFoundPage what="profile" />;
  if (profile.error && !(profile.error instanceof ApiError && profile.error.status === 404)) {
    return (
      <div className="pump-page max-w-[720px]">
        <ErrorState message={errorLine(profile.error)} onRetry={() => void profile.refetch()} />
      </div>
    );
  }

  const p = profile.data ?? null;
  const shown = p?.displayName ? cleanText(p.displayName, 64) : null;
  const held = (portfolio?.positions ?? []).filter((x) => BigInt(x.balance || '0') > 0n);

  return (
    <div className="pump-page max-w-[1120px]">
      <GlassCard strong marking={own ? 'You' : undefined}>
        {profile.isLoading ? (
          <Skeleton height={88} />
        ) : (
          <div className="flex flex-wrap items-start gap-4">
            <span className="pump-card__avatar">
              <TokenAvatar src={p?.avatar ?? null} seed={addr} alt="Avatar" size={88} />
            </span>
            <div className="grid min-w-0 flex-1 gap-1.5">
              <Eyebrow>Profile</Eyebrow>
              <h1 className="m-0 truncate text-28 font-semibold tracking-tight text-bone md:text-36">
                {shown ?? (p?.name ? displayName(p.name) : shortAddress(addr))}
              </h1>
              {p?.name && shown && (
                <span className="text-14 font-medium text-bone">{displayName(p.name)}</span>
              )}
              <span className="flex items-start gap-1 font-mono text-13 text-bone-dim">
                <span className="min-w-0 break-all">{addr}</span>
                <CopyButton value={addr} label="Copy address" />
              </span>
              {emoji && <EmojiAddress emoji={emoji} display="short" className="text-16" />}
              {p?.x && (
                <a
                  href={`https://x.com/${encodeURIComponent(p.x.handle)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-14"
                >
                  @{cleanText(p.x.handle, 32)} on X
                </a>
              )}
              {p?.bio && (
                <p className="m-0 mt-2 whitespace-pre-line break-words text-14 text-bone-dim">
                  {cleanMultiline(p.bio)}
                </p>
              )}
              {p && (
                <span className="mt-2 text-13 text-bone-faint">
                  {p.createdTokens === 1 ? '1 coin launched' : `${p.createdTokens} coins launched`}
                  {/* 0 = first seen in genesis or unknown: no join date to show */}
                  {p.joinedAt > 0 && (
                    <>
                      {' '}
                      · joined <TimeAgo ts={p.joinedAt} suffix=" ago" />
                    </>
                  )}
                </span>
              )}
            </div>
            {own && p && (
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => setEditing(true)}>Edit profile</Button>
                <LinkButton href="/create" variant="primary">
                  Launch coin
                </LinkButton>
              </div>
            )}
          </div>
        )}
      </GlassCard>

      <Tabs<ProfileTab>
        label="Profile"
        value={tab}
        onChange={setTab}
        items={[
          { id: 'created', label: 'Created', badge: created.data?.length },
          { id: 'held', label: 'Held', badge: held.length || undefined },
          {
            id: 'replies',
            label: 'Replies',
            badge: replies.hasNextPage ? undefined : replies.items.length || undefined,
          },
        ]}
        renderPanel={(id) => {
          if (id === 'created') {
            if (created.isLoading) return <Skeleton height={180} />;
            if (created.error)
              return (
                <ErrorState
                  compact
                  message={errorLine(created.error)}
                  onRetry={() => void created.refetch()}
                />
              );
            const list = created.data ?? [];
            return list.length === 0 ? (
              <EmptyState compact phrase="No coins launched yet." seed={addr} />
            ) : (
              <div className="grid gap-gap md:grid-cols-2">
                {list.map((t) => (
                  <TokenCard key={t.ta ?? t.denom} token={t} />
                ))}
              </div>
            );
          }
          if (id === 'held') {
            if (heldLoading) return <Skeleton height={180} />;
            if (heldError) return <ErrorState compact message={errorLine(heldError)} />;
            return held.length === 0 ? (
              <EmptyState compact phrase="No coins held." seed={`${addr}-held`} />
            ) : (
              <ul className="m-0 list-none p-0">
                {held.map((x) => (
                  <HeldRow key={x.ta} p={x} />
                ))}
              </ul>
            );
          }
          if (replies.isLoading) return <Skeleton height={180} />;
          if (replies.error)
            return (
              <ErrorState
                compact
                message={errorLine(replies.error)}
                onRetry={() => void replies.refetch()}
              />
            );
          return replies.items.length === 0 ? (
            <EmptyState compact phrase="No replies yet." seed={`${addr}-replies`} />
          ) : (
            <div className="grid gap-3">
              <ul className="m-0 list-none p-0">
                {replies.items.map((c) => (
                  <ReplyRow key={c.id} c={c} />
                ))}
              </ul>
              {replies.hasNextPage && (
                <Button
                  variant="ghost"
                  onClick={() => void replies.fetchNextPage()}
                  loading={replies.isFetchingNextPage}
                >
                  Load more
                </Button>
              )}
            </div>
          );
        }}
      />

      {own && p && <EditProfile open={editing} profile={p} onClose={() => setEditing(false)} />}
    </div>
  );
}
