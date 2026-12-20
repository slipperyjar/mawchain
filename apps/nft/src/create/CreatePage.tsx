/**
 * `/create` (P15 §4): the creator wizard. 1 Collection → 2 Assets → 3 Phases → 4 Reveal →
 * 5 Review & deploy. Deploy uploads the art (`POST /media`, kind `nft`), publishes the metadata
 * folder, the placeholder and the allowlists (`POST /media/collection`), then signs one
 * `MsgCreateCollection` (memo `degen:app=nft;v=1`) and opens the drop page. Uploads already done
 * are kept, so a retry after a failure resumes where it stopped.
 */
import { DENOM } from '@degen/config';
import { useDegen, useWallet } from '@degen/react';
import { deriveCollectionAddress, msgs, toHex } from '@degen/sdk';
import { Button, NotchedCard, cleanText, cn, formatBps, formatCount } from '@degen/ui';
import { useNavigate } from '@tanstack/react-router';
import { Check, Circle, Loader } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { Degen } from '../components/Degen';
import { useChainClock } from '../hooks/useChainClock';
import { useMintFeeBps } from '../hooks/useChainParams';
import { useUploader } from '../hooks/useEnsureSession';
import { useTxAction } from '../hooks/useTxAction';
import { prepareArt, runPool } from '../lib/assets';
import { errorLine } from '../lib/errors';
import { createdCollection } from '../lib/events';
import { parseDegen } from '../lib/money';
import { savePendingReveal } from '../lib/reveal';
import { useUi } from '../state/ui';
import { PhaseEditor, newPhase, phaseIssues, toDrafts } from './PhaseEditor';
import { allowlistsToPublish, missingRoots, phasesForChain } from './phasesForChain';
import {
  assetIssues,
  collectionIssues,
  itemName,
  revealIssues,
  royaltyBps,
  STEPS,
  supplyOf,
  type WizardState,
} from './state';
import { StepAssets, StepCollection, StepReveal } from './steps';

type Stage = 'session' | 'avatar' | 'art' | 'placeholder' | 'publish' | 'deploy';
const STAGES: Array<{ id: Stage; label: string }> = [
  { id: 'session', label: 'Sign in (no gas)' },
  { id: 'avatar', label: 'Upload avatar' },
  { id: 'art', label: 'Upload art' },
  { id: 'placeholder', label: 'Upload placeholder' },
  { id: 'publish', label: 'Publish metadata and allowlists' },
  { id: 'deploy', label: 'Deploy collection' },
];

const initial = (now: number): WizardState => ({
  name: '',
  symbol: '',
  description: '',
  avatar: null,
  royalty: '5',
  royaltyRecipient: '',
  transferable: true,
  adminMint: false,
  assetMode: 'upload',
  items: [],
  traits: null,
  customBaseUri: '',
  customSupply: '',
  phases: [newPhase(undefined, now)],
  reveal: 'now',
  placeholder: null,
});

export function CreatePage() {
  const { client } = useDegen();
  const wallet = useWallet();
  const me = wallet.address;
  const openConnect = useUi((s) => s.openConnect);
  const navigate = useNavigate();
  const { now } = useChainClock(5000);
  const mintFee = useMintFeeBps();
  const { upload, ensure } = useUploader();
  const { api } = useDegen();
  const { run } = useTxAction();
  const [s, setS] = useState<WizardState>(() => initial(Date.now()));
  const [step, setStep] = useState(0);
  const [stage, setStage] = useState<Stage | null>(null);
  const [done, setDone] = useState<Set<Stage>>(new Set());
  const [progress, setProgress] = useState<{ n: number; of: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const uploaded = useRef(new Map<string, string>());
  const salt = useRef<Uint8Array | null>(null);
  const patch = (p: Partial<WizardState>) => setS((prev) => ({ ...prev, ...p }));

  const issues = useMemo(
    () => [
      collectionIssues(s),
      assetIssues(s),
      phaseIssues(s.phases, now).map((x) =>
        x.index >= 0 ? `Phase ${x.index + 1}: ${x.message}` : x.message,
      ),
      revealIssues(s),
      [],
    ],
    [s, now],
  );
  const stepOk = (i: number) => (issues[i]?.length ?? 0) === 0;
  const allOk = issues.every((x) => x.length === 0);
  const supply = supplyOf(s);
  const busy = stage !== null;

  const mark = (st: Stage) => setDone((d) => new Set(d).add(st));

  const fileKey = (f: Blob, name: string) => `${name}:${f.size}:${(f as File).lastModified ?? 0}`;
  const uploadOnce = async (blob: Blob, name: string, kind: 'image' | 'nft') => {
    const k = `${kind}:${fileKey(blob, name)}`;
    const hit = uploaded.current.get(k);
    if (hit) return hit;
    const ready = kind === 'nft' ? await prepareArt({ name, blob }) : { blob, filename: name };
    const up = await upload(ready.blob, ready.filename, kind);
    uploaded.current.set(k, up.url);
    return up.url;
  };

  const deploy = async () => {
    if (!me) {
      openConnect();
      return;
    }
    if (!allOk) return;
    setError(null);
    try {
      setStage('session');
      await ensure();
      mark('session');

      let avatar: string | undefined;
      if (s.avatar) {
        setStage('avatar');
        avatar = await uploadOnce(s.avatar, s.avatar.name, 'image');
      }
      mark('avatar');

      let items: Array<{
        name: string;
        image: string;
        attributes: Array<{ trait_type: string; value: string }>;
      }> = [];
      if (s.assetMode === 'upload') {
        setStage('art');
        let n = 0;
        setProgress({ n, of: s.items.length });
        const urls = await runPool(s.items, 4, async (it) => {
          const url = await uploadOnce(it.file.blob, it.file.name, 'nft');
          setProgress({ n: ++n, of: s.items.length });
          return url;
        });
        items = s.items.map((it, i) => ({
          name: itemName(s.name, it, i + 1),
          image: urls[i] as string,
          attributes: it.attributes,
        }));
      }
      mark('art');

      let placeholder: { name: string; image: string } | undefined;
      if (s.reveal === 'later' && s.placeholder) {
        setStage('placeholder');
        placeholder = {
          name: `${cleanText(s.name, 48)} (unrevealed)`,
          image: await uploadOnce(s.placeholder, s.placeholder.name, 'nft'),
        };
      }
      mark('placeholder');

      setStage('publish');
      const drafts = toDrafts(s.phases);
      const phases = phasesForChain(drafts);
      const allowlists = allowlistsToPublish(drafts);
      const description = s.description.trim() || undefined;
      const needPublish = !!avatar || items.length > 0 || !!placeholder || allowlists.length > 0;
      const pub = needPublish
        ? await api.publishCollection({
            image: avatar,
            description,
            items,
            placeholder,
            allowlists,
          })
        : null;
      if (pub && missingRoots(phases, pub.allowlists).length)
        throw new Error('A published allowlist root does not match the phase');
      mark('publish');

      setStage('deploy');
      const baseUri =
        s.assetMode === 'upload' ? (pub?.baseUri ?? undefined) : s.customBaseUri || undefined;
      salt.current ??= crypto.getRandomValues(new Uint8Array(32));
      const expected = deriveCollectionAddress(me, salt.current);
      const r = await run(
        [
          msgs.nftlaunch.createCollection({
            creator: me,
            salt: toHex(salt.current),
            symbol: s.symbol,
            name: s.name.trim(),
            description,
            imageUri: pub?.imageUri ?? undefined,
            baseUri: s.reveal === 'now' ? baseUri : undefined,
            placeholderUri: s.reveal === 'later' ? (pub?.placeholderUri ?? undefined) : undefined,
            maxSupply: supply,
            royaltyBps: royaltyBps(s.royalty) ?? 0,
            royaltyRecipient: s.royaltyRecipient || undefined,
            transferable: s.transferable,
            adminMint: s.adminMint,
            phases,
          }),
        ],
        { description: `Deploying ${cleanText(s.name, 40)}` },
      );
      const tx = await client.getTx(r.txHash).catch(() => null);
      const address = (tx && createdCollection(tx.events)) || expected;
      if (s.reveal === 'later' && baseUri) savePendingReveal(address, baseUri);
      mark('deploy');
      setStage(null);
      void navigate({ to: '/drops/$addr', params: { addr: address }, search: { deployed: 1 } });
    } catch (e) {
      setError(errorLine(e));
      setStage(null);
    }
  };

  const firstPrice = parseDegen(s.phases[0]?.price ?? '0');

  return (
    <div className="mx-auto grid w-full max-w-[960px] gap-gap-lg px-4 py-5 md:px-6">
      <header className="grid gap-1">
        <span className="mark">[ LAUNCHPAD ]</span>
        <h1 className="m-0 font-display text-36 uppercase text-bone">Launch collection</h1>
      </header>
      <ol className="m-0 flex list-none flex-wrap gap-2 p-0" aria-label="Steps">
        {STEPS.map((label, i) => (
          <li key={label}>
            <button
              type="button"
              disabled={busy || i > step}
              aria-current={i === step ? 'step' : undefined}
              onClick={() => setStep(i)}
              className={cn(
                'border px-3 py-1 text-13',
                i === step
                  ? 'border-chem text-bone'
                  : i < step
                    ? 'border-line text-bone-dim hover:border-line-strong'
                    : 'border-line text-bone-faint',
              )}
            >
              <span className="font-mono">{i + 1}</span> {label}
              {i < step && stepOk(i) && (
                <Check size={12} className="ml-1 inline text-up" aria-label="done" />
              )}
            </button>
          </li>
        ))}
      </ol>

      <NotchedCard title={STEPS[step]} marking={`[ STEP ${step + 1} / ${STEPS.length} ]`}>
        {step === 0 && <StepCollection s={s} patch={patch} me={me} />}
        {step === 1 && <StepAssets s={s} patch={patch} />}
        {step === 2 && (
          <PhaseEditor
            forms={s.phases}
            onChange={(phases) => patch({ phases })}
            now={now}
            issues={phaseIssues(s.phases, now)}
          />
        )}
        {step === 3 && <StepReveal s={s} patch={patch} />}
        {step === 4 && (
          <div className="grid gap-4">
            <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-14">
              <dt className="text-bone-faint">Collection</dt>
              <dd className="m-0 text-bone">
                {cleanText(s.name, 64)}{' '}
                <span className="font-mono text-bone-faint">{s.symbol}</span>
              </dd>
              <dt className="text-bone-faint">Supply</dt>
              <dd className="m-0 font-mono text-bone">{formatCount(supply)}</dd>
              <dt className="text-bone-faint">Royalty</dt>
              <dd className="m-0 text-bone">
                {formatBps(royaltyBps(s.royalty) ?? 0, 2)} to {s.royaltyRecipient || 'your wallet'}
              </dd>
              <dt className="text-bone-faint">Transfers</dt>
              <dd className="m-0 text-bone">{s.transferable ? 'Transferable' : 'Soulbound'}</dd>
              <dt className="text-bone-faint">Assets</dt>
              <dd className="m-0 text-bone">
                {s.assetMode === 'upload'
                  ? `${s.items.length} images, published on deploy`
                  : s.customBaseUri || 'Set at reveal'}
              </dd>
              <dt className="text-bone-faint">Reveal</dt>
              <dd className="m-0 text-bone">
                {s.reveal === 'now' ? 'Now' : 'Later (placeholder until then)'}
              </dd>
              <dt className="text-bone-faint">Phases</dt>
              <dd className="m-0 grid gap-1 text-bone">
                {toDrafts(s.phases).map((p, i) => (
                  <span key={s.phases[i]?.key}>
                    {cleanText(p.name, 32)} · {new Date(p.start).toLocaleString()} ·{' '}
                    <Degen value={parseDegen(p.price) ?? 0n} /> ·{' '}
                    {p.allowlist.length ? `${p.allowlist.length} allowlisted` : 'public'}
                  </span>
                ))}
              </dd>
            </dl>
            {mintFee !== null && firstPrice !== null && firstPrice > 0n && (
              <p className="m-0 text-13 text-bone-faint">
                The platform keeps {formatBps(mintFee, 2)} of each mint payment; the rest waits in
                your proceeds until you withdraw it. Prices in {DENOM.display}.
              </p>
            )}
            {issues.some((x) => x.length) && (
              <ul role="alert" className="m-0 grid gap-1 p-0 text-13 text-down">
                {issues.flat().map((x) => (
                  <li key={x} className="list-none">
                    {x}
                  </li>
                ))}
              </ul>
            )}
            {(busy || done.size > 0) && (
              <ol className="m-0 grid list-none gap-1 p-0 text-14" aria-label="Deploy progress">
                {STAGES.map((st) => (
                  <li key={st.id} className="flex items-center gap-2">
                    {done.has(st.id) ? (
                      <Check size={14} className="text-up" aria-label="done" />
                    ) : stage === st.id ? (
                      <Loader
                        size={14}
                        className="animate-spin text-chem"
                        aria-label="in progress"
                      />
                    ) : (
                      <Circle size={14} className="text-bone-faint" aria-label="waiting" />
                    )}
                    <span className={stage === st.id ? 'text-bone' : 'text-bone-dim'}>
                      {st.label}
                      {st.id === 'art' && progress && ` ${progress.n} / ${progress.of}`}
                    </span>
                  </li>
                ))}
              </ol>
            )}
            {error && (
              <p role="alert" className="m-0 text-13 text-down">
                {error}
              </p>
            )}
          </div>
        )}
      </NotchedCard>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button variant="ghost" disabled={step === 0 || busy} onClick={() => setStep((x) => x - 1)}>
          Back
        </Button>
        {step < STEPS.length - 1 ? (
          <div className="flex items-center gap-3">
            {!stepOk(step) && <span className="text-13 text-down">{issues[step]?.[0]}</span>}
            <Button
              variant="primary"
              disabled={!stepOk(step)}
              onClick={() => setStep((x) => x + 1)}
            >
              Next
            </Button>
          </div>
        ) : (
          <Button
            variant="primary"
            size="lg"
            loading={busy}
            disabled={!allOk}
            onClick={() => void deploy()}
          >
            {me ? (error ? 'Retry deploy' : 'Deploy collection') : 'Connect to deploy'}
          </Button>
        )}
      </div>
    </div>
  );
}
