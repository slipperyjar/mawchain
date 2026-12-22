/**
 * `/` (P16 §3): one big field. As the visitor types: the rules light up, then the chain answers
 * availability (`Resolve` + `Price`), the price for 1–5 years, or "Taken — expires in …" with the
 * owner. Lookalikes of verified names get a warning.
 */
import { DENOM } from '@degen/config';
import { useDebounced, useName } from '@degen/react';
import { TLD, formatName } from '@degen/sdk/core';
import {
  AddressLabel,
  Badge,
  ErrorState,
  Eyebrow,
  GlassBackdrop,
  GlassCard,
  Input,
  MawRipple,
  SectionHead,
  Skeleton,
  useIsMobile,
  useNow,
} from '@degen/ui';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { Check, Search as SearchIcon, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Degen, LookalikeNotice } from '../components/bits.tsx';
import { ClaimedPanel, RegisterPanel } from '../components/RegisterPanel.tsx';
import { checkName, lookalikeOf } from '../lib/rules.ts';
import {
  NameStatus,
  useNameRecord,
  useNamesParams,
  usePrice,
  type NameView,
} from '../lib/queries.ts';
import { dateText, untilText } from '../lib/time.ts';
import { VERIFIED_NAMES } from '../lib/verified.ts';

export const SEARCH_DEBOUNCE_MS = 250;

function Rules({ input }: { input: string }) {
  const c = checkName(input);
  return (
    <ul className="nm-rules" aria-label="Name rules">
      {c.rules.map((r) => (
        <li key={r.id} className={`nm-rules__item ${input ? (r.ok ? 'is-ok' : 'is-bad') : ''}`}>
          {input && !r.ok ? (
            <X size={14} strokeWidth={2} aria-hidden />
          ) : (
            <Check size={14} strokeWidth={2} aria-hidden />
          )}
          <span>{r.label}</span>
          <span className="dg-sr-only">{input ? (r.ok ? ' — passes' : ' — fails') : ''}</span>
        </li>
      ))}
      {c.unicode && (
        <li className="nm-rules__item is-bad">
          <X size={14} strokeWidth={2} aria-hidden />
          <span>Unicode names are not supported</span>
        </li>
      )}
    </ul>
  );
}

function Taken({ view, graceMs }: { view: NameView; graceMs: number }) {
  const now = useNow(60_000);
  const owner = useName(view.owner);
  const grace = view.status === NameStatus.NAME_STATUS_GRACE;
  return (
    <GlassCard as="div" className="nm-result nm-result--taken">
      <div className="nm-result__head">
        <Badge tone={grace ? 'wait' : 'khaki'}>{grace ? 'In grace' : 'Taken'}</Badge>
        <span className="nm-result__name">{formatName(view.name)}</span>
      </div>
      <p className="nm-result__line">
        {grace ? (
          <>
            Expired {dateText(view.expiresAt)}. Only the owner can renew it until{' '}
            {dateText(view.expiresAt + graceMs)}; after that anyone can claim it.
          </>
        ) : (
          <>
            Taken — expires {untilText(view.expiresAt, now)} ({dateText(view.expiresAt)}).
          </>
        )}
      </p>
      <p className="nm-result__line">
        Owner <AddressLabel address={view.owner} name={owner.name} />
      </p>
      <Link to="/$name" params={{ name: view.name }} className="nm-link">
        View {formatName(view.name)}
      </Link>
    </GlassCard>
  );
}

function PriceTable({ perYear, maxYears }: { perYear: string; maxYears: number }) {
  const n = Math.min(5, maxYears);
  return (
    <table className="nm-prices">
      <caption className="dg-sr-only">Price by term</caption>
      <tbody>
        {Array.from({ length: n }, (_, i) => (
          <tr key={i}>
            <th scope="row">{i + 1} yr</th>
            <td>
              <Degen value={BigInt(perYear) * BigInt(i + 1)} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Result({ name }: { name: string }) {
  const params = useNamesParams();
  const record = useNameRecord(name);
  const price = usePrice(name, 1);
  // Kept across the refetch that turns the name from "available" into "taken" (by us).
  const [claimed, setClaimed] = useState<{ name: string; primary: boolean } | null>(null);
  if (claimed?.name === name) return <ClaimedPanel name={name} primary={claimed.primary} />;
  if (record.isError || price.isError)
    return (
      <ErrorState
        compact
        title="Chain did not answer"
        message="Could not check this name. Try again in a moment."
        onRetry={() => {
          void record.refetch();
          void price.refetch();
        }}
      />
    );
  if (record.isLoading || price.isLoading || !price.data) return <Skeleton height={120} />;
  if (record.data) return <Taken view={record.data} graceMs={params.data?.gracePeriodMs ?? 0} />;
  const perYear = price.data.pricePerYear?.amount ?? '0';
  return (
    <GlassCard as="div" strong className="nm-result nm-result--free">
      <div className="nm-result__head">
        <Badge tone="up">Available</Badge>
        <span className="nm-result__name">{formatName(name)}</span>
      </div>
      <div className="nm-result__grid">
        {/^\d+$/.test(perYear) && (
          <PriceTable perYear={perYear} maxYears={params.data?.maxYears ?? 5} />
        )}
        <RegisterPanel
          name={name}
          maxYears={params.data?.maxYears}
          onClaimed={(primary) => setClaimed({ name, primary })}
        />
      </div>
    </GlassCard>
  );
}

function Pricing() {
  const params = useNamesParams();
  if (!params.data) return null;
  const p = params.data;
  const tiers = [
    { label: '3 characters', value: p.priceLen3 },
    { label: '4 characters', value: p.priceLen4 },
    { label: '5+ characters', value: p.priceLen5Plus },
  ];
  return (
    <section className="nm-section" aria-labelledby="pricing-title">
      <SectionHead
        id="pricing-title"
        index="01"
        mark="Pricing"
        title="Price per year"
        sub={`Shorter names cost more. Terms run 1 to ${Math.min(5, p.maxYears)} years, paid in test ${DENOM.display}.`}
      />
      <dl className="nm-tiers">
        {tiers.map((t) => (
          <div key={t.label} className="nm-tier">
            <dt className="nm-tier__label">{t.label}</dt>
            <dd className="nm-tier__value">
              <Degen value={t.value} />
            </dd>
          </div>
        ))}
      </dl>
      <p className="nm-muted">
        After expiry the owner keeps a grace period of {Math.round(p.gracePeriodMs / 86_400_000)}{' '}
        days to renew. Test {DENOM.display} has no value.
      </p>
    </section>
  );
}

const HOW = [
  {
    title: 'Shown everywhere',
    body: 'Set a primary name and every app shows it instead of your address.',
  },
  {
    title: 'A send target',
    body: 'Anyone can send to the name. It resolves to the owner while the name is active.',
  },
  {
    title: 'Yours to keep',
    body: 'Renew before expiry. Transfer it to another wallet whenever you like.',
  },
];

function HowItWorks() {
  return (
    <section className="nm-section" aria-labelledby="how-title">
      <SectionHead id="how-title" index="02" mark="How it works" title="One name, every app" />
      <ol className="nm-how">
        {HOW.map((h, i) => (
          <li key={h.title} className="nm-how__item">
            <span className="nm-how__index" aria-hidden>
              {String(i + 1).padStart(2, '0')}
            </span>
            <h3 className="nm-how__title">{h.title}</h3>
            <p className="nm-how__body">{h.body}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function SearchPage() {
  const search = useSearch({ from: '/' });
  const navigate = useNavigate({ from: '/' });
  const mobile = useIsMobile();
  const [input, setInput] = useState(search.q ?? '');
  const [debounced] = useDebounced(input, SEARCH_DEBOUNCE_MS);
  const check = checkName(debounced);
  const lookalike = check.valid ? lookalikeOf(check.name, VERIFIED_NAMES) : null;

  useEffect(() => {
    const q = debounced.trim();
    if ((search.q ?? '') !== q) void navigate({ search: q ? { q } : {}, replace: true });
  }, [debounced, navigate, search.q]);

  return (
    <div className="nm-home">
      <section className="nm-hero" aria-labelledby="names-title">
        <GlassBackdrop variant="hero" />
        <div className="nm-hero__inner">
          <div className="nm-hero__copy">
            <Eyebrow>Names · {TLD}</Eyebrow>
            <h1 id="names-title" className="nm-hero__title">
              Claim your <span>{TLD}</span>
            </h1>
            <p className="nm-hero__sub">
              One name for every app: shown instead of your address, usable as a send target.
            </p>
            <form
              className="nm-search"
              role="search"
              onSubmit={(e) => {
                e.preventDefault();
                if (check.valid) void navigate({ to: '/$name', params: { name: check.name } });
              }}
            >
              <Input
                label="Name"
                hideLabel
                value={input}
                onChange={(e) => setInput(e.target.value.slice(0, 64))}
                placeholder="anon"
                autoFocus={!mobile}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                inputMode="url"
                enterKeyHint="go"
                maxLength={64}
                prefix={<SearchIcon size={20} strokeWidth={1.75} aria-hidden />}
                suffix={<span className="nm-search__tld">{TLD}</span>}
                wrapperClassName="nm-search__field"
                className="nm-search__input"
              />
            </form>
            <Rules input={debounced} />
          </div>
          <span className="nm-hero__emblem" aria-hidden>
            <MawRipple rings={12} start={12} step={20} width={2} from={0.85} to={0.1} box={340} />
          </span>
        </div>
      </section>

      <div className="nm-page">
        <section className="nm-section" aria-live="polite" aria-label="Result">
          {lookalike && <LookalikeNotice name={check.name} of={lookalike} />}
          {check.valid ? (
            <Result name={check.name} />
          ) : debounced.trim() ? (
            <p className="nm-muted">Fix the rules above to check availability.</p>
          ) : null}
        </section>

        <Pricing />
        <HowItWorks />
      </div>
    </div>
  );
}
