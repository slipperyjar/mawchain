/**
 * Deploy a coin (P11 §2): image (crop + media upload with in-form sign-in), name, ticker,
 * description, socials, optional first buy with a token preview and the max-dev-buy cap, the
 * vanity TA forged ahead of time, a live board card and the fees. Every field is checked with the
 * chain's own rules (01 §6) before anything is signed, so no gas goes on a rejection.
 */
import { DENOM } from '@degen/config';
import { useBalance, useSendTx, useWallet } from '@degen/react';
import { TxError, links, math, msgs } from '@degen/sdk';
import {
  AmountInput,
  Badge,
  Button,
  Eyebrow,
  Input,
  NotchedCard,
  Textarea,
  useIsMobile,
  formatAmount,
  formatBps,
  parseAmountInput,
  txToast,
  type Humanized,
} from '@degen/ui';
import { useNavigate } from '@tanstack/react-router';
import { useMemo, useRef, useState, type FormEvent } from 'react';
import { ImageField, type ImageValue } from '../components/create/ImageField';
import { VanityIndicator } from '../components/create/VanityIndicator';
import { PageHead } from '../components/PageHead';
import { TokenCardView, type CardData } from '../components/TokenCard';
import { useLaunchParams, useTokenRules } from '../hooks/useChainParams';
import { useVanityTA } from '../hooks/useVanityTA';
import { maxDevBuyQuote, previewDevBuy, type DevBuyPreview } from '../lib/curve';
import { humanizeError } from '../lib/errors';
import {
  MAX_NAME_CHARS,
  charCount,
  normalizeSymbolInput,
  validateCreate,
  validateImageUri,
  type CreateFields,
} from '../lib/validate';
import { useUi } from '../state/ui';

const FORM_ID = 'pump-create';

/** udegen kept aside for the network fee (same reserve as the trade panel's MAX). */
export const GAS_RESERVE = 50_000n;

type TextField = 'name' | 'symbol' | 'description' | 'x' | 'telegram' | 'website';
const EMPTY: Record<TextField, string> = {
  name: '',
  symbol: '',
  description: '',
  x: '',
  telegram: '',
  website: '',
};
const FIELD_ORDER: Array<keyof CreateFields> = [
  'imageUri',
  'name',
  'symbol',
  'description',
  'x',
  'telegram',
  'website',
];

/** Dev buy preview or the curve math refusal (tiny amounts give ErrZeroOutput). */
function safePreview(
  quote: bigint,
  params: Parameters<typeof previewDevBuy>[1] | null,
): { preview: DevBuyPreview | null; error: string | null } {
  if (!params || quote <= 0n) return { preview: null, error: null };
  try {
    return { preview: previewDevBuy(quote.toString(), params), error: null };
  } catch (e) {
    return { preview: null, error: humanizeError(e).title };
  }
}

export function CreatePage() {
  const navigate = useNavigate();
  const wallet = useWallet();
  const openConnect = useUi((s) => s.openConnect);
  const { params, error: paramsError } = useLaunchParams();
  const { rules } = useTokenRules();
  const { balance } = useBalance();
  const vanity = useVanityTA(wallet.address, params ? params.requiredTaSuffix : null);
  const tx = useSendTx();
  const mobile = useIsMobile();
  const formRef = useRef<HTMLFormElement>(null);

  const [f, setF] = useState(EMPTY);
  const [image, setImage] = useState<ImageValue | null>(null);
  const [devBuy, setDevBuy] = useState('');
  const [touched, setTouched] = useState<Partial<Record<keyof CreateFields, true>>>({});
  const [submitted, setSubmitted] = useState(false);
  const [submitError, setSubmitError] = useState<Humanized | null>(null);

  const schemeError = image ? validateImageUri(image.url, rules.imageSchemes) : null;
  const onChainImage = image && !schemeError ? image : null;
  const fields: CreateFields = {
    ...f,
    imageUri: onChainImage?.url ?? '',
    imageSha256: onChainImage?.sha256 ?? '',
  };
  const errors = validateCreate(fields, rules);
  const errorOf = (k: keyof CreateFields) => (touched[k] || submitted ? errors[k] : undefined);
  const touch = (k: keyof CreateFields) => setTouched((t) => (t[k] ? t : { ...t, [k]: true }));
  const set = (k: TextField, v: string) => setF((p) => ({ ...p, [k]: v }));

  const devBuyUnits = parseAmountInput(devBuy, DENOM.exponent) ?? 0n;
  const { preview, error: devBuyMathError } = useMemo(
    () => safePreview(devBuyUnits, params?.curve ?? null),
    [devBuyUnits, params],
  );
  const createFee = BigInt(params?.createFee ?? '0');
  const needed = createFee + devBuyUnits + GAS_RESERVE;
  const insufficient = wallet.address !== null && balance !== null && BigInt(balance) < needed;
  const maxDevBuy = useMemo(() => {
    if (!params) return null;
    const cap = BigInt(maxDevBuyQuote(params.curve));
    if (balance === null) return cap.toString();
    const spendable = BigInt(balance) - createFee - GAS_RESERVE;
    return (spendable < cap ? (spendable > 0n ? spendable : 0n) : cap).toString();
  }, [params, balance, createFee]);

  const fresh = params ? math.curve.newCurveState(params.curve) : null;
  const card: CardData = {
    ta: vanity.state.status === 'ready' ? vanity.state.ta : null,
    symbol: f.symbol,
    name: f.name,
    image: image?.url ?? null,
    description: f.description || null,
    creator: wallet.address,
    creatorName: wallet.name,
    createdAt: Date.now(),
    status: 'curve',
    mcapQuote:
      params && fresh ? math.curve.mcapAt(preview?.after ?? fresh, params.curve.totalSupply) : '0',
    progressBps: preview?.progressBps ?? 0,
    complete: false,
    replies: 0,
  };

  const devBuyError =
    devBuyMathError ??
    (preview?.tooLarge
      ? `First buy is capped at ${formatAmount(preview.maxQuote, DENOM.exponent)} ${DENOM.display}`
      : undefined);
  const busy = tx.isBusy;
  const ready = vanity.state.status === 'ready';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    setSubmitError(null);
    if (!wallet.address) {
      openConnect();
      return;
    }
    const firstBad = FIELD_ORDER.find((k) => errors[k]);
    if (firstBad) {
      formRef.current?.querySelector<HTMLElement>(`[name="${firstBad}"]`)?.focus();
      return;
    }
    if (!params || vanity.state.status !== 'ready' || devBuyError || insufficient) return;
    const ta = vanity.state.ta;
    const opt = (v: string) => (v === '' ? undefined : v);
    const t = txToast.pending({ description: `Launching $${f.symbol}` });
    try {
      const msg = msgs.launchpad.create({
        creator: wallet.address,
        salt: vanity.state.saltHex,
        symbol: f.symbol,
        name: f.name,
        metadata: {
          description: opt(f.description),
          imageUri: opt(fields.imageUri),
          imageSha256: opt(fields.imageSha256),
          x: opt(f.x),
          telegram: opt(f.telegram),
          website: opt(f.website),
        },
        devBuyQuote: devBuyUnits > 0n ? devBuyUnits.toString() : undefined,
        // A fresh curve has no front-runner inside the same tx: the preview is exact.
        minTokensOut: preview?.tokensOut,
      });
      const r = await tx.send([msg]);
      t.confirmed({ height: r.height ?? 0, hash: r.txHash });
      await navigate({ to: '/t/$ta', params: { ta }, search: { deployed: 1 } });
    } catch (err) {
      const h = humanizeError(err);
      t.failed({ ...h, hash: err instanceof TxError ? err.txHash : null });
      if (
        err instanceof TxError &&
        (err.errorName === 'ErrTaExists' || err.errorName === 'ErrTaSuffix')
      ) {
        vanity.regrind();
      }
      setSubmitError(h);
    }
  };

  let cta;
  if (!wallet.address) {
    cta = (
      <Button type="button" variant="primary" size="lg" block onClick={openConnect}>
        Connect wallet
      </Button>
    );
  } else if (insufficient) {
    cta = (
      <Button type="button" size="lg" block disabled>
        Not enough {DENOM.display}
      </Button>
    );
  } else if (!ready) {
    cta = (
      <Button type="button" size="lg" block disabled>
        Finding address…
      </Button>
    );
  } else {
    cta = (
      <Button type="submit" form={FORM_ID} variant="primary" size="lg" block loading={busy}>
        Launch coin
      </Button>
    );
  }

  const suffix = params?.requiredTaSuffix ?? '';
  return (
    <div className="pump-page max-w-[1120px] pb-44 lg:pb-12">
      <PageHead
        eyebrow="Launchpad"
        title="Launch a coin"
        lead="Picture, name, ticker. The coin trades on the bonding curve and moves into a Swap pool when the curve sells out."
      />

      <div className="grid gap-gap-lg lg:grid-cols-[minmax(0,1fr)_380px]">
        <form
          id={FORM_ID}
          ref={formRef}
          onSubmit={(e) => void submit(e)}
          noValidate
          className="grid content-start gap-gap-lg"
        >
          <NotchedCard strong title="Coin">
            <div className="grid gap-4">
              <ImageField
                value={image}
                onChange={(v) => {
                  setImage(v);
                  touch('imageUri');
                }}
                schemeError={schemeError}
                seed={card.ta ?? (f.symbol || 'new-coin')}
              />
              <Input
                name="name"
                label="Name"
                aside={
                  <span className="dg-mono">
                    {charCount(f.name)}/{MAX_NAME_CHARS}
                  </span>
                }
                placeholder="Glass Frog"
                autoComplete="off"
                value={f.name}
                onChange={(e) => set('name', e.target.value)}
                onBlur={() => touch('name')}
                error={errorOf('name')}
              />
              <Input
                name="symbol"
                label="Ticker"
                mono
                prefix={<span className="text-bone-faint">$</span>}
                placeholder="FROG"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                value={f.symbol}
                onChange={(e) => set('symbol', normalizeSymbolInput(e.target.value))}
                onBlur={() => touch('symbol')}
                error={errorOf('symbol')}
                hint="A–Z and 0–9, up to 10"
              />
              <Textarea
                name="description"
                label="Description"
                rows={3}
                placeholder="What is this coin about?"
                value={f.description}
                onChange={(e) => set('description', e.target.value)}
                onBlur={() => touch('description')}
                error={errorOf('description')}
                hint={`${charCount(f.description)}/${rules.maxDescriptionLen}`}
              />
            </div>
          </NotchedCard>

          <NotchedCard title="Links" marking="Optional">
            <div className="grid gap-4 md:grid-cols-3">
              <Input
                name="x"
                label="X"
                inputMode="url"
                placeholder="https://x.com/…"
                value={f.x}
                onChange={(e) => set('x', e.target.value.trim())}
                onBlur={() => touch('x')}
                error={errorOf('x')}
              />
              <Input
                name="telegram"
                label="Telegram"
                inputMode="url"
                placeholder="https://t.me/…"
                value={f.telegram}
                onChange={(e) => set('telegram', e.target.value.trim())}
                onBlur={() => touch('telegram')}
                error={errorOf('telegram')}
              />
              <Input
                name="website"
                label="Website"
                inputMode="url"
                placeholder="https://…"
                value={f.website}
                onChange={(e) => set('website', e.target.value.trim())}
                onBlur={() => touch('website')}
                error={errorOf('website')}
              />
            </div>
          </NotchedCard>

          <NotchedCard title="First buy" marking="Optional">
            <div className="grid gap-3">
              <AmountInput
                label="Amount"
                value={devBuy}
                onChange={setDevBuy}
                decimals={DENOM.exponent}
                symbol={DENOM.display}
                balance={wallet.address ? balance : null}
                max={wallet.address ? maxDevBuy : null}
                error={devBuyError}
              />
              {preview && !preview.tooLarge && (
                <p className="m-0 text-14 text-bone-dim" aria-live="polite">
                  You get{' '}
                  <span className="dg-mono text-bone">
                    {formatAmount(preview.tokensOut, 6)} ${f.symbol || 'TICKER'}
                  </span>{' '}
                  (
                  {formatBps(
                    Number(
                      (BigInt(preview.tokensOut) * 10_000n) /
                        BigInt(params?.curve.totalSupply ?? '1'),
                    ),
                    2,
                  )}{' '}
                  of supply)
                </p>
              )}
              {params && (
                <p className="m-0 text-13 text-bone-faint">
                  The first buy is limited to {formatBps(params.curve.maxDevBuyBps ?? 0)} of the
                  curve
                  {preview
                    ? ` (up to ${formatAmount(preview.maxQuote, DENOM.exponent)} ${DENOM.display})`
                    : ''}
                  . It goes through the same curve and fee as everyone else.
                </p>
              )}
            </div>
          </NotchedCard>

          <NotchedCard title="Address">
            <VanityIndicator state={vanity.state} suffix={suffix} onRegrind={vanity.regrind} />
          </NotchedCard>

          {submitError && (
            <p role="alert" className="dg-field__error m-0">
              {submitError.title}
              {submitError.hint ? `. ${submitError.hint}` : ''}
            </p>
          )}
          {paramsError && (
            <p role="alert" className="dg-field__error m-0">
              Could not read the launchpad parameters from the chain.{' '}
              {humanizeError(paramsError).hint}
            </p>
          )}
        </form>

        <aside className="grid content-start gap-gap-lg lg:sticky lg:top-[calc(var(--testnet-bar-h)+var(--topbar-h)+16px)] lg:self-start">
          <div className="grid gap-2">
            <Eyebrow>Preview on the board</Eyebrow>
            <TokenCardView data={card} href={null} marking={<Badge kind="ON CURVE" />} />
          </div>
          <NotchedCard title="Fees">
            <dl className="dg-kv m-0">
              <div className="dg-kv__row">
                <dt>Create fee</dt>
                <dd className="dg-mono">
                  {params
                    ? `${formatAmount(params.createFee, DENOM.exponent)} ${DENOM.display}`
                    : '—'}
                </dd>
              </div>
              <div className="dg-kv__row">
                <dt>First buy</dt>
                <dd className="dg-mono">
                  {formatAmount(devBuyUnits, DENOM.exponent)} {DENOM.display}
                </dd>
              </div>
              <div className="dg-kv__row">
                <dt>incl. trade fee {params ? formatBps(params.curve.tradeFeeBps) : ''}</dt>
                <dd className="dg-mono">
                  {formatAmount(preview?.fee ?? '0', DENOM.exponent)} {DENOM.display}
                </dd>
              </div>
              <div className="dg-kv__row">
                <dt>Total</dt>
                <dd className="dg-mono text-bone">
                  {formatAmount(createFee + devBuyUnits, DENOM.exponent)} {DENOM.display} + network
                  fee
                </dd>
              </div>
            </dl>
          </NotchedCard>
          {mobile ? (
            <div className="pump-trade-bar fixed inset-x-0 z-30 grid gap-2 p-3">
              <span className="flex items-baseline justify-between gap-3 text-13 text-bone-dim">
                Total
                <span className="dg-mono text-bone">
                  {formatAmount(createFee + devBuyUnits, DENOM.exponent)} {DENOM.display} + network
                  fee
                </span>
              </span>
              {cta}
            </div>
          ) : (
            <div className="grid">{cta}</div>
          )}
          {insufficient && (
            <p className="m-0 text-13 text-bone-faint">
              You need {formatAmount(needed, DENOM.exponent)} {DENOM.display} including the network
              fee.{' '}
              <a
                href={links().faucet(wallet.address ?? undefined)}
                target="_blank"
                rel="noopener noreferrer"
              >
                Get test {DENOM.display} from the faucet
              </a>
              .
            </p>
          )}
        </aside>
      </div>
    </div>
  );
}
