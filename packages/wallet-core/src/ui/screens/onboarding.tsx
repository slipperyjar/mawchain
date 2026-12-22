/**
 * Onboarding (P08 §2.1): create (phrase → check 3 words → password) or import (phrase or key),
 * then "Your address" with the faucet link. Also the Unlock screen.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { Check, Copy, Eye, KeyRound, Lock, Plus, ShieldCheck, SmilePlus } from 'lucide-react';
import { BECH32, BRAND, DENOM } from '@degen/config';
import {
  Button,
  Eyebrow,
  Input,
  MawRipple,
  Modal,
  NotchedCard,
  SegmentedControl,
  Textarea,
  createLinks,
} from '@degen/ui';
import type { NewSecret } from '../../backend.ts';
import { copySecret } from '../../clipboard.ts';
import { CLIPBOARD_CLEAR_MS, MIN_PASSWORD_LENGTH } from '../../constants.ts';
import { parsePrivateKey } from '../../keyring.ts';
import {
  checkVerifyWords,
  createMnemonic,
  isValidMnemonic,
  normalizeMnemonic,
  pickVerifyPositions,
  unknownWords,
  type WordCount,
} from '../../mnemonic.ts';
import { passwordStrength } from '../../password.ts';
import { AddressSpellings } from '../address.tsx';
import { Notice, PasswordField, QrCode } from '../components.tsx';
import { errorText, useAccount, useBackend, usePlatform, useView } from '../context.tsx';

type Step =
  | { id: 'start' }
  | { id: 'show'; words: WordCount; phrase: string }
  | { id: 'verify'; phrase: string; positions: number[] }
  | { id: 'import' }
  | { id: 'password'; secret: NewSecret; from: 'create' | 'import' };

export function BrowserWalletWarning() {
  const platform = usePlatform();
  if (!platform.browserWallet) return null;
  return (
    <Notice tone="warn" title="Browser wallet — use the extension for daily use">
      This wallet lives in this browser profile. Clearing site data deletes it, so keep your phrase
      offline.
    </Notice>
  );
}

export function PhraseGrid({ phrase, testId }: { phrase: string; testId?: string }) {
  const words = phrase.split(' ');
  return (
    <ol className="wl-phrase" data-testid={testId}>
      {words.map((w, i) => (
        <li key={i} className="wl-phrase__word">
          <span className="wl-phrase__n dg-mono">{String(i + 1).padStart(2, '0')}</span>
          <span className="wl-phrase__w">{w}</span>
        </li>
      ))}
    </ol>
  );
}

/** Copies a secret and tells the user when the clipboard will be cleared. */
export function CopySecretButton({
  secret,
  label = 'Copy phrase',
}: {
  secret: string;
  label?: string;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="wl-stack wl-stack--tight">
      <Button
        variant="ghost"
        size="sm"
        icon={<Copy size={14} strokeWidth={1.5} />}
        onClick={() => void copySecret(secret).then((ok) => setCopied(ok))}
      >
        {label}
      </Button>
      {copied && (
        <p className="wl-muted" role="status">
          Copied. The clipboard clears in {CLIPBOARD_CLEAR_MS / 1000} s.
        </p>
      )}
    </div>
  );
}

/** The brand emblem of the welcome screens: the ink mark inside white ripples (03 §11.3). */
function Emblem({ size = 168 }: { size?: number }) {
  return (
    <span className="wl-emblem" style={{ width: size, height: size }} aria-hidden>
      <MawRipple rings={11} start={12} step={17} width={2.4} from={0.9} to={0.08} box={220} />
    </span>
  );
}

/** Progress of a multi-step flow: one segment per step, the current one filled. */
function StepHeader({
  step,
  of,
  title,
  lead,
}: {
  step: number;
  of: number;
  title: string;
  lead?: ReactNode;
}) {
  return (
    <header className="wl-step">
      <div
        className="wl-step__bar"
        role="progressbar"
        aria-label="Setup progress"
        aria-valuemin={1}
        aria-valuemax={of}
        aria-valuenow={step}
      >
        {Array.from({ length: of }, (_, i) => (
          <span key={i} className={i < step ? 'wl-step__seg wl-step__seg--on' : 'wl-step__seg'} />
        ))}
      </div>
      <Eyebrow>{`Step ${step} of ${of}`}</Eyebrow>
      <h1 className="wl-head__title">{title}</h1>
      {lead && <p className="wl-lead">{lead}</p>}
    </header>
  );
}

const FEATURES: Array<{ icon: ReactNode; title: string; text: string }> = [
  {
    icon: <KeyRound size={18} strokeWidth={1.5} />,
    title: 'Keys stay on this device',
    text: 'Encrypted with your password. Nobody can recover them for you.',
  },
  {
    icon: <SmilePlus size={18} strokeWidth={1.5} />,
    title: 'An address you can read',
    text: `Every ${BECH32.accAddr}1 address also has a 22-emoji spelling. Paste either one.`,
  },
  {
    icon: <ShieldCheck size={18} strokeWidth={1.5} />,
    title: 'Nothing signs on its own',
    text: 'Each request shows the site, the balance change and the risk first.',
  },
];

export function Onboarding({ onCreated }: { onCreated: (created: boolean) => void }) {
  const backend = useBackend();
  const [step, setStep] = useState<Step>({ id: 'start' });
  const [revealed, setRevealed] = useState(false);
  const [verify, setVerify] = useState<Record<number, string>>({});
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [importKind, setImportKind] = useState<'phrase' | 'key'>('phrase');
  const [importText, setImportText] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const strength = passwordStrength(password);
  const unknown = importKind === 'phrase' ? unknownWords(importText) : [];

  const startCreate = (words: WordCount) =>
    setStep({ id: 'show', words, phrase: createMnemonic(words) });

  const submitImport = () => {
    setImportError(null);
    if (importKind === 'phrase') {
      const phrase = normalizeMnemonic(importText);
      if (!isValidMnemonic(phrase)) {
        setImportError(
          unknown.length
            ? `Not in the word list: ${unknown.slice(0, 3).join(', ')}`
            : 'Enter a valid 12 or 24 word phrase',
        );
        return;
      }
      setStep({ id: 'password', secret: { kind: 'mnemonic', mnemonic: phrase }, from: 'import' });
    } else {
      try {
        const key = parsePrivateKey(importText);
        setStep({
          id: 'password',
          secret: { kind: 'privateKey', privateKey: key },
          from: 'import',
        });
      } catch (e) {
        setImportError(errorText(e));
      }
    }
  };

  const submitVerify = () => {
    if (step.id !== 'verify') return;
    const answers = Object.fromEntries(step.positions.map((pos) => [pos, verify[pos] ?? '']));
    if (!checkVerifyWords(step.phrase, answers)) {
      setVerifyError('Some words do not match. Check your copy.');
      return;
    }
    setStep({
      id: 'password',
      secret: { kind: 'mnemonic', mnemonic: step.phrase },
      from: 'create',
    });
  };

  const submitPassword = async () => {
    if (step.id !== 'password') return;
    setError(null);
    if (password !== confirm) {
      setError('Passwords do not match');
      return;
    }
    setBusy(true);
    onCreated(true);
    try {
      await backend.createWallet({ secret: step.secret, password });
    } catch (e) {
      onCreated(false);
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (step.id === 'start') {
    return (
      <div className="wl-onboard wl-onboard--welcome wl-stack" data-testid="onboarding">
        <div className="wl-welcome">
          <Emblem />
          <Eyebrow>{`${BRAND.short} Wallet`}</Eyebrow>
          <h1 className="wl-hero">Your keys stay with you</h1>
          <p className="wl-lead">
            A wallet for {BRAND.name}: send, swap, stake and sign in to apps, with keys that never
            leave this device.
          </p>
        </div>
        <BrowserWalletWarning />
        <div className="wl-stack wl-stack--tight">
          <Button
            variant="primary"
            block
            icon={<Plus size={16} strokeWidth={1.5} />}
            onClick={() => {
              setRevealed(false);
              startCreate(12);
            }}
          >
            Create a new wallet
          </Button>
          <Button
            variant="secondary"
            block
            icon={<KeyRound size={16} strokeWidth={1.5} />}
            onClick={() => setStep({ id: 'import' })}
          >
            I already have a wallet
          </Button>
        </div>
        <ul className="wl-features">
          {FEATURES.map((f) => (
            <li key={f.title} className="wl-features__item">
              <span className="wl-features__icon" aria-hidden>
                {f.icon}
              </span>
              <span>
                <span className="wl-features__title">{f.title}</span>
                <span className="wl-features__text">{f.text}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  if (step.id === 'show') {
    return (
      <div className="wl-onboard wl-stack">
        <StepHeader
          step={1}
          of={3}
          title="Save your secret phrase"
          lead={`These ${step.words} words are the only way to restore this wallet. Write them down in order and keep them offline.`}
        />
        <SegmentedControl
          label="Phrase length"
          value={String(step.words) as '12' | '24'}
          onChange={(v) => startCreate(Number(v) as WordCount)}
          options={[
            { value: '12', label: '12 words' },
            { value: '24', label: '24 words' },
          ]}
          size="sm"
        />
        <div className={revealed ? 'wl-vault wl-vault--open' : 'wl-vault'}>
          <div aria-hidden={revealed ? undefined : true}>
            <PhraseGrid phrase={step.phrase} testId="new-phrase" />
          </div>
          {!revealed && (
            <button
              type="button"
              className="wl-vault__cover"
              onClick={() => setRevealed(true)}
              data-testid="reveal-phrase"
            >
              <span className="wl-vault__icon" aria-hidden>
                <Eye size={20} strokeWidth={1.5} />
              </span>
              <span className="wl-vault__title">Reveal phrase</span>
              <span className="wl-vault__hint">Make sure nobody can see your screen</span>
            </button>
          )}
        </div>
        {revealed && <CopySecretButton secret={step.phrase} />}
        <Notice tone="danger" title="Never share these words">
          Anyone with this phrase controls the wallet. No site, app or person from {BRAND.short}{' '}
          will ever ask for it.
        </Notice>
        <div className="wl-actions">
          <Button variant="ghost" onClick={() => setStep({ id: 'start' })}>
            Back
          </Button>
          <Button
            variant="primary"
            disabled={!revealed}
            onClick={() => {
              setVerify({});
              setVerifyError(null);
              setStep({
                id: 'verify',
                phrase: step.phrase,
                positions: pickVerifyPositions(step.words),
              });
            }}
          >
            I wrote it down
          </Button>
        </div>
      </div>
    );
  }

  if (step.id === 'verify') {
    return (
      <form
        className="wl-onboard wl-stack"
        onSubmit={(e) => {
          e.preventDefault();
          submitVerify();
        }}
      >
        <StepHeader
          step={2}
          of={3}
          title="Check your copy"
          lead="Enter these words from your phrase to make sure it was written down right."
        />
        {step.positions.map((pos, i) => (
          <Input
            key={pos}
            label={`Word #${pos + 1}`}
            value={verify[pos] ?? ''}
            onChange={(e) => setVerify((v) => ({ ...v, [pos]: e.target.value }))}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            autoFocus={i === 0}
            mono
            data-testid={`verify-word-${pos + 1}`}
          />
        ))}
        {verifyError && <Notice tone="danger" title={verifyError} />}
        <div className="wl-actions">
          <Button
            variant="ghost"
            type="button"
            onClick={() =>
              setStep({
                id: 'show',
                words: step.phrase.split(' ').length as WordCount,
                phrase: step.phrase,
              })
            }
          >
            Show phrase
          </Button>
          <Button variant="primary" type="submit">
            Continue
          </Button>
        </div>
      </form>
    );
  }

  if (step.id === 'import') {
    return (
      <form
        className="wl-onboard wl-stack"
        onSubmit={(e) => {
          e.preventDefault();
          submitImport();
        }}
      >
        <StepHeader
          step={1}
          of={2}
          title="Import a wallet"
          lead="Restore a wallet from its secret phrase or a private key. It stays on this device."
        />
        <SegmentedControl
          label="What to import"
          value={importKind}
          onChange={(v) => {
            setImportKind(v);
            setImportText('');
            setImportError(null);
          }}
          options={[
            { value: 'phrase', label: 'Secret phrase' },
            { value: 'key', label: 'Private key' },
          ]}
          size="sm"
        />
        {importKind === 'phrase' ? (
          <Textarea
            label="Secret phrase"
            hint="12 or 24 words separated by spaces"
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            rows={4}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            data-testid="import-phrase"
          />
        ) : (
          <Input
            label="Private key"
            hint="64 hex characters"
            type="password"
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            autoComplete="off"
            spellCheck={false}
            mono
            data-testid="import-key"
          />
        )}
        {unknown.length > 0 && importKind === 'phrase' && (
          <p className="wl-muted dg-tone--wait">
            Not in the word list: {unknown.slice(0, 3).join(', ')}
          </p>
        )}
        {importError && <Notice tone="danger" title={importError} />}
        <div className="wl-actions">
          <Button variant="ghost" type="button" onClick={() => setStep({ id: 'start' })}>
            Back
          </Button>
          <Button variant="primary" type="submit" disabled={!importText.trim()}>
            Continue
          </Button>
        </div>
      </form>
    );
  }

  return (
    <form
      className="wl-onboard wl-stack"
      onSubmit={(e) => {
        e.preventDefault();
        void submitPassword();
      }}
    >
      <StepHeader
        step={step.from === 'create' ? 3 : 2}
        of={step.from === 'create' ? 3 : 2}
        title="Set a password"
        lead={`It unlocks the wallet on this device. At least ${MIN_PASSWORD_LENGTH} characters.`}
      />
      <PasswordField
        label="Password"
        value={password}
        onChange={setPassword}
        showStrength
        autoFocus
        autoComplete="new-password"
        testId="new-password"
      />
      <PasswordField
        label="Repeat password"
        value={confirm}
        onChange={setConfirm}
        autoComplete="new-password"
        testId="confirm-password"
      />
      {error && <Notice tone="danger" title={error} />}
      <div className="wl-actions">
        <Button
          variant="ghost"
          type="button"
          onClick={() => setStep({ id: 'start' })}
          disabled={busy}
        >
          Cancel
        </Button>
        <Button
          variant="primary"
          type="submit"
          loading={busy}
          disabled={!strength.acceptable || !confirm}
          data-testid="create-wallet"
        >
          {step.from === 'create' ? 'Create wallet' : 'Import wallet'}
        </Button>
      </div>
    </form>
  );
}

/** "Your address" (P08 §2.1): both spellings of the new address and the faucet link. */
export function YourAddress({ onDone }: { onDone: () => void }) {
  const account = useAccount();
  const view = useView();
  const platform = usePlatform();
  const links = useMemo(() => createLinks(view.network.env), [view.network.env]);
  if (!account) return null;
  return (
    <div className="wl-onboard wl-stack" data-testid="your-address">
      <header className="wl-done">
        <span className="wl-done__badge" aria-hidden>
          <Check size={22} strokeWidth={2} />
        </span>
        <Eyebrow>Wallet ready</Eyebrow>
        <h1 className="wl-head__title">Meet your address</h1>
        <p className="wl-lead">
          It has two spellings that lead to the same wallet: the {BECH32.accAddr}1 address and 22
          emoji. Share either one to get paid.
        </p>
      </header>
      <NotchedCard strong className="wl-receive-card">
        <div className="wl-receive">
          <QrCode text={account.address} size={144} label="QR code of your address" />
          <AddressSpellings address={account.address} />
        </div>
      </NotchedCard>
      <p className="wl-muted">
        Wallet addresses start with <span className="dg-mono">{BECH32.accAddr}1</span>. Tokens have
        longer addresses of their own: never send coins to a token address.
      </p>
      <Button
        variant="primary"
        block
        onClick={() => platform.openUrl(links.faucet(account.address))}
      >
        Get test {DENOM.display}
      </Button>
      <Button variant="secondary" block onClick={onDone} data-testid="open-wallet">
        Open wallet
      </Button>
    </div>
  );
}

export function Unlock() {
  const backend = useBackend();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetText, setResetText] = useState('');

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await backend.unlock(password);
      setPassword('');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="wl-onboard wl-stack"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      data-testid="unlock"
    >
      <div className="wl-welcome wl-welcome--compact">
        <Emblem size={132} />
        <Eyebrow>{`${BRAND.short} Wallet · Locked`}</Eyebrow>
        <h1 className="wl-hero">Welcome back</h1>
        <p className="wl-lead">Enter your password to unlock the wallet.</p>
      </div>
      <BrowserWalletWarning />
      <PasswordField
        label="Password"
        value={password}
        onChange={setPassword}
        autoFocus
        error={error}
        testId="unlock-password"
      />
      <Button
        variant="primary"
        block
        type="submit"
        loading={busy}
        disabled={!password}
        icon={<Lock size={16} strokeWidth={1.5} />}
      >
        Unlock
      </Button>
      <Button variant="ghost" size="sm" type="button" onClick={() => setResetOpen(true)}>
        Forgot password?
      </Button>
      <Modal
        open={resetOpen}
        onClose={() => setResetOpen(false)}
        eyebrow="Reset"
        title="Reset this wallet"
        description="The password cannot be recovered. Reset deletes the encrypted wallet from this device; import your phrase again afterwards."
        footer={
          <div className="wl-actions">
            <Button variant="ghost" onClick={() => setResetOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={resetText !== 'RESET'}
              onClick={() => {
                setResetOpen(false);
                void backend.resetWallet();
              }}
            >
              Reset wallet
            </Button>
          </div>
        }
      >
        <Input
          label='Type "RESET" to confirm'
          value={resetText}
          onChange={(e) => setResetText(e.target.value)}
          autoComplete="off"
        />
      </Modal>
    </form>
  );
}
