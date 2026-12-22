/**
 * Creator panel (P15 §4), shown only to the creator: withdraw mint proceeds, reveal (until the
 * metadata is frozen), freeze metadata (irreversible, confirmed), admin mint when enabled, edit
 * phases before the first one starts, and the collection banner.
 */
import { DENOM } from '@degen/config';
import { useDegen, useWallet } from '@degen/react';
import { msgs } from '@degen/sdk';
import type { NftCollection } from '@degen/types';
import {
  amountToInput,
  Button,
  Input,
  Modal,
  MonoValue,
  GlassCard,
  Textarea,
  toast,
} from '@degen/ui';
import { useQueryClient } from '@tanstack/react-query';
import { ImageUp } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { PhaseEditor, phaseIssues, toDrafts, type PhaseForm } from '../create/PhaseEditor';
import { allowlistsToPublish, missingRoots, phasesForChain } from '../create/phasesForChain';
import { nftKeys } from '../hooks/keys';
import { useChainClock } from '../hooks/useChainClock';
import { useChainCollection, type ChainCollection } from '../hooks/useChainCollection';
import { useUploader } from '../hooks/useEnsureSession';
import { useTxAction } from '../hooks/useTxAction';
import { parseAccountList } from '../lib/accounts';
import { errorLine } from '../lib/errors';
import { fmtDegen } from '../lib/money';
import { baseUriIssue, clearPendingReveal, pendingReveal } from '../lib/reveal';

function Section({
  title,
  marking,
  children,
}: {
  title: string;
  marking: string;
  children: ReactNode;
}) {
  return (
    <GlassCard title={title} marking={marking}>
      <div className="grid gap-3">{children}</div>
    </GlassCard>
  );
}

function formsFromChain(chain: ChainCollection, allowlists: Record<string, string[]>): PhaseForm[] {
  return chain.phases.map((p) => ({
    key: `c${p.index}`,
    name: p.name,
    start: p.start,
    end: p.end,
    price: amountToInput(p.price, DENOM.exponent),
    perWalletLimit: p.perWalletLimit,
    allowlist: allowlists[p.merkleRoot] ?? [],
    allowlistText: (allowlists[p.merkleRoot] ?? []).join('\n'),
  }));
}

function EditPhases({ chain, onDone }: { chain: ChainCollection; onDone: () => void }) {
  const { api } = useDegen();
  const wallet = useWallet();
  const { now } = useChainClock();
  const { ensure } = useUploader();
  const { run, busy } = useTxAction();
  const [forms, setForms] = useState<PhaseForm[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void (async () => {
      const roots = [...new Set(chain.phases.map((p) => p.merkleRoot).filter(Boolean))];
      const lists: Record<string, string[]> = {};
      for (const r of roots) {
        const l = await api.nftAllowlist(r).catch(() => null);
        if (l) lists[r] = l.addresses;
      }
      if (live) setForms(formsFromChain(chain, lists));
    })();
    return () => {
      live = false;
    };
  }, [api, chain]);

  if (!forms) return <p className="m-0 text-13 text-bone-faint">Loading phases…</p>;
  const issues = phaseIssues(forms, now);
  const save = async () => {
    const creator = wallet.address;
    if (!creator || issues.length) return;
    setError(null);
    try {
      const drafts = toDrafts(forms);
      const phases = phasesForChain(drafts);
      const lists = allowlistsToPublish(drafts);
      if (lists.length) {
        await ensure();
        const up = await api.publishCollection({ allowlists: lists });
        const missing = missingRoots(phases, up.allowlists);
        if (missing.length) throw new Error('The published allowlist root does not match');
      }
      await run([msgs.nftlaunch.updatePhases({ creator, collection: chain.address, phases })], {
        description: 'Updating mint phases',
        collection: chain.address,
      });
      onDone();
    } catch (e) {
      setError(errorLine(e));
    }
  };
  return (
    <div className="grid gap-3">
      <PhaseEditor forms={forms} onChange={setForms} now={now} issues={issues} />
      {error && (
        <p role="alert" className="m-0 text-13 text-down">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button
          variant="primary"
          loading={busy}
          disabled={issues.length > 0}
          onClick={() => void save()}
        >
          Save phases
        </Button>
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

export function CreatorPanel({ c }: { c: NftCollection }) {
  const { api } = useDegen();
  const wallet = useWallet();
  const qc = useQueryClient();
  const me = wallet.address;
  const { now } = useChainClock();
  const { chain } = useChainCollection(c.address);
  const { run, busy } = useTxAction();
  const { upload, ensure } = useUploader();
  const [baseUri, setBaseUri] = useState('');
  const [freezeOpen, setFreezeOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [recipients, setRecipients] = useState('');
  const [bannerBusy, setBannerBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bannerRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setBaseUri(pendingReveal(c.address) ?? '');
  }, [c.address]);

  // maw1… or emoji addresses (02 §8.1); the chain gets the canonical maw1…
  const parsed = useMemo(() => parseAccountList(recipients), [recipients]);
  const rcpt = parsed.accounts;
  const badRcpt = parsed.bad;
  const rcptError = badRcpt.length
    ? `${badRcpt.length === 1 ? `"${badRcpt[0]}" is` : `${badRcpt.length} entries are`} not a wallet address`
    : rcpt.length > 100
      ? `At most 100 wallets per mint (${rcpt.length} entered)`
      : undefined;

  if (!chain || !me || chain.creator !== me) return null;
  const locked = chain.phases.length > 0 && (chain.phases[0]?.start ?? 0) <= now;
  const proceeds = BigInt(chain.proceeds || '0');
  const uriIssue = baseUri ? baseUriIssue(baseUri) : null;

  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errorLine(e));
    }
  };

  return (
    <section aria-label="Creator panel" className="grid gap-gap-lg md:grid-cols-2">
      <Section title="Proceeds" marking="Creator">
        <p className="m-0 text-14 text-bone-dim">
          <MonoValue className="text-22 text-bone">{fmtDegen(proceeds)}</MonoValue> {DENOM.display}{' '}
          from mints, after the platform fee.
        </p>
        <Button
          variant="primary"
          loading={busy}
          disabled={proceeds === 0n}
          onClick={() =>
            void act(() =>
              run([msgs.nftlaunch.withdrawProceeds({ creator: me, collection: c.address })], {
                description: `Withdrawing ${fmtDegen(proceeds)} ${DENOM.display}`,
                collection: c.address,
              }),
            )
          }
        >
          {proceeds === 0n ? 'Nothing to withdraw' : 'Withdraw proceeds'}
        </Button>
      </Section>

      <Section title={chain.revealed ? 'Metadata' : 'Reveal'} marking="Metadata">
        {chain.metadataFrozen ? (
          <p className="m-0 text-14 text-bone-dim">Metadata is frozen. Nobody can change it.</p>
        ) : (
          <>
            <p className="m-0 text-13 text-bone-faint">
              {chain.revealed
                ? `Base URI: ${chain.baseUri}`
                : 'Items show the placeholder until you set the metadata folder.'}
            </p>
            <Input
              label="Metadata folder (base URI)"
              mono
              placeholder="https://… or ipfs://…/"
              value={baseUri}
              onChange={(e) => setBaseUri(e.target.value.trim())}
              error={uriIssue ?? undefined}
              hint="Item n reads {base URI}n.json"
            />
            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                loading={busy}
                disabled={!baseUri || !!uriIssue || baseUri === chain.baseUri}
                onClick={() =>
                  void act(async () => {
                    await run(
                      [msgs.nftlaunch.reveal({ creator: me, collection: c.address, baseUri })],
                      {
                        description: 'Revealing metadata',
                        collection: c.address,
                      },
                    );
                    clearPendingReveal(c.address);
                  })
                }
              >
                {chain.revealed ? 'Update metadata' : 'Reveal'}
              </Button>
              <Button
                variant="danger"
                disabled={!chain.revealed}
                onClick={() => setFreezeOpen(true)}
              >
                Freeze metadata
              </Button>
            </div>
          </>
        )}
      </Section>

      <Section title="Mint phases" marking="Schedule">
        {locked ? (
          <p className="m-0 text-14 text-bone-dim">
            The first phase has started: phases are locked.
          </p>
        ) : editing ? (
          <EditPhases chain={chain} onDone={() => setEditing(false)} />
        ) : (
          <>
            <p className="m-0 text-13 text-bone-faint">
              Phases can change until the first one starts. Counters reset on save.
            </p>
            <Button variant="secondary" onClick={() => setEditing(true)}>
              Edit phases
            </Button>
          </>
        )}
      </Section>

      {chain.adminMint && (
        <Section title="Admin mint" marking="Airdrop">
          <Textarea
            label="Recipients"
            hint={
              rcpt.length
                ? `${rcpt.length} ${rcpt.length === 1 ? 'wallet' : 'wallets'}${
                    parsed.duplicates ? `, ${parsed.duplicates} repeated skipped` : ''
                  }. Each gets one NFT for free.`
                : 'One wallet per line: maw1… or an emoji address. Up to 100, one NFT each, free.'
            }
            rows={4}
            className="font-mono text-12"
            value={recipients}
            onChange={(e) => setRecipients(e.target.value)}
            error={rcptError}
          />
          <Button
            variant="primary"
            loading={busy}
            disabled={rcpt.length === 0 || rcpt.length > 100 || badRcpt.length > 0}
            onClick={() =>
              void act(async () => {
                await run(
                  [
                    msgs.nftlaunch.adminMint({
                      creator: me,
                      collection: c.address,
                      recipients: rcpt,
                    }),
                  ],
                  {
                    description: `Minting to ${rcpt.length} wallets`,
                    collection: c.address,
                  },
                );
                setRecipients('');
              })
            }
          >
            Mint to {rcpt.length || 'recipients'}
          </Button>
        </Section>
      )}

      <Section title="Banner" marking="Profile">
        <p className="m-0 text-13 text-bone-faint">
          Wide image, at least 1500 px. PNG, JPEG, WebP or GIF up to 2 MB.
        </p>
        <Button
          variant="secondary"
          icon={<ImageUp size={14} />}
          loading={bannerBusy}
          onClick={() => bannerRef.current?.click()}
        >
          {c.banner ? 'Replace banner' : 'Upload banner'}
        </Button>
        <input
          ref={bannerRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          className="dg-sr-only"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file) return;
            setBannerBusy(true);
            await act(async () => {
              await ensure();
              const up = await upload(file, file.name, 'banner');
              await api.putCollectionProfile(c.address, { banner: up.url });
              void qc.invalidateQueries({ queryKey: ['degen', 'nftCollection', c.address] });
              toast.success('Banner updated');
            });
            setBannerBusy(false);
          }}
        />
      </Section>

      {error && (
        <p role="alert" className="m-0 text-13 text-down md:col-span-2">
          {error}
        </p>
      )}

      <Modal
        open={freezeOpen}
        onClose={() => setFreezeOpen(false)}
        title="Freeze metadata?"
        eyebrow="Cannot be undone"
        size="sm"
        description="After this nobody, you included, can change the metadata of this collection. This cannot be undone."
        footer={
          <div className="flex w-full gap-2">
            <Button variant="ghost" onClick={() => setFreezeOpen(false)}>
              Keep editable
            </Button>
            <Button
              variant="danger"
              className="flex-1"
              loading={busy}
              onClick={() =>
                void act(async () => {
                  await run(
                    [msgs.nftlaunch.freezeMetadata({ creator: me, collection: c.address })],
                    {
                      description: 'Freezing metadata',
                      collection: c.address,
                      invalidate: [nftKeys.chainCollection(c.address)],
                    },
                  );
                  setFreezeOpen(false);
                })
              }
            >
              Freeze forever
            </Button>
          </div>
        }
      />
    </section>
  );
}
