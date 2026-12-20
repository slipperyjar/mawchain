/**
 * The large search (P09 §1): the format is recognised locally first (hash, height, address, emoji
 * address, TA, validator, name); anything else goes to the results page backed by `GET /v1/search`.
 * A typed emoji address shows the `maw1…` it resolves to before the search runs (03 §6).
 */
import { useMemo, useState, type FormEvent } from 'react';
import { useRouter } from '@tanstack/react-router';
import { ArrowRight, Search } from 'lucide-react';
import { BECH32 } from '@degen/config';
import { AddressError, TLD, fromEmojiAddress, looksLikeEmojiAddress } from '@degen/sdk';
import { Button, MonoValue, cn } from '@degen/ui';
import { detectQuery, pathFor } from '../lib/search';

type Resolved = { ok: true; address: string } | { ok: false; reason: string } | null;

/** What a typed emoji address stands for: the account, or why it does not form one. */
export function resolveEmoji(raw: string): Resolved {
  const q = raw.trim();
  if (!q || !looksLikeEmojiAddress(q)) return null;
  try {
    return { ok: true, address: fromEmojiAddress(q) };
  } catch (e) {
    return {
      ok: false,
      reason:
        e instanceof AddressError && e.code === 'BAD_CHECKSUM'
          ? 'This emoji address has a typo or belongs to another network.'
          : e instanceof AddressError && e.code === 'WRONG_LENGTH'
            ? 'Not a full emoji address: it has 22 emoji.'
            : 'One of these emoji is not in the emoji address alphabet.',
    };
  }
}

export function SearchBox({
  autoFocus,
  initial = '',
  compact,
}: {
  autoFocus?: boolean;
  initial?: string;
  /** the inline variant of the search page */
  compact?: boolean;
}) {
  const router = useRouter();
  const [q, setQ] = useState(initial);
  const resolved = useMemo(() => resolveEmoji(q), [q]);
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const t = detectQuery(q);
    if (!t) return;
    const path =
      pathFor(t) ?? `/search?q=${encodeURIComponent(t.kind === 'text' ? t.q : q.trim())}`;
    router.history.push(path);
  };
  return (
    <div className="flex w-full flex-col gap-2">
      <form
        role="search"
        onSubmit={onSubmit}
        className={cn('scan-search', compact && 'scan-search--compact')}
      >
        <Search className="scan-search__icon" size={18} strokeWidth={1.75} aria-hidden />
        <input
          className="scan-search__input"
          aria-label="Search by tx hash, block, address, emoji address, token, name"
          placeholder={`Tx hash, block, ${BECH32.accAddr}1… or emoji address, name${TLD}`}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          autoFocus={autoFocus}
          spellCheck={false}
          autoCapitalize="none"
          autoComplete="off"
          enterKeyHint="search"
        />
        <Button
          type="submit"
          variant="primary"
          aria-label="Search"
          iconEnd={<ArrowRight size={16} strokeWidth={1.75} />}
        >
          <span className="max-md:sr-only">Search</span>
        </Button>
      </form>
      {resolved && (
        <p
          className={cn('scan-resolved', !resolved.ok && 'scan-resolved--bad')}
          data-testid="emoji-resolved"
          role={resolved.ok ? 'status' : 'alert'}
        >
          {resolved.ok ? (
            <>
              Emoji address of{' '}
              <MonoValue className="break-all" title={resolved.address}>
                {resolved.address}
              </MonoValue>
            </>
          ) : (
            resolved.reason
          )}
        </p>
      )}
    </div>
  );
}
