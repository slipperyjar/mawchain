/**
 * The large search (P09 §1): the format is recognised locally first (hash, height, address, TA,
 * validator, name); anything else goes to the results page backed by `GET /v1/search`.
 */
import { useState, type FormEvent } from 'react';
import { useRouter } from '@tanstack/react-router';
import { Search } from 'lucide-react';
import { TLD } from '@degen/sdk';
import { Button, Input } from '@degen/ui';
import { detectQuery, pathFor } from '../lib/search';

export function SearchBox({ autoFocus, initial = '' }: { autoFocus?: boolean; initial?: string }) {
  const router = useRouter();
  const [q, setQ] = useState(initial);
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const t = detectQuery(q);
    if (!t) return;
    const path =
      pathFor(t) ?? `/search?q=${encodeURIComponent(t.kind === 'text' ? t.q : q.trim())}`;
    router.history.push(path);
  };
  return (
    <form role="search" onSubmit={onSubmit} className="flex w-full gap-2">
      <div className="min-w-0 flex-1">
        <Input
          aria-label="Search by tx hash, block, address, token, name"
          placeholder={`Tx hash, block, address, token address, name${TLD}, symbol`}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          autoFocus={autoFocus}
          spellCheck={false}
          autoCapitalize="none"
          autoComplete="off"
          enterKeyHint="search"
        />
      </div>
      <Button type="submit" variant="primary" icon={<Search size={16} strokeWidth={1.75} />}>
        Search
      </Button>
    </form>
  );
}
