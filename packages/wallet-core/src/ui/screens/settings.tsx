/**
 * Settings (P08 §2.9): accounts (rename, add, hide, import), show phrase (password + warning),
 * password, auto-lock, network with a custom node (warning), number format, sound, blocklist, reset.
 */
import { useState } from 'react';
import { Eye, EyeOff, Lock, Plus, RefreshCw } from 'lucide-react';
import { BRAND, ENVS, type DegenEnv } from '@degen/config';
import {
  Button,
  EmojiAddress,
  Input,
  Modal,
  NotchedCard,
  SegmentedControl,
  Select,
  Switch,
  Textarea,
  TimeAgo,
  cleanText,
  setSoundEnabled,
  shortAddress,
} from '@degen/ui';
import type { AccountView, NewSecret } from '../../backend.ts';
import { AUTO_LOCK_MAX_MINUTES, AUTO_LOCK_MIN_MINUTES } from '../../constants.ts';
import { parsePrivateKey } from '../../keyring.ts';
import { isValidMnemonic, normalizeMnemonic } from '../../mnemonic.ts';
import { passwordStrength } from '../../password.ts';
import type { NumberStyle } from '../../settings.ts';
import { useEmojiAddress } from '../address.tsx';
import { Notice, PasswordField, ScreenHeader } from '../components.tsx';
import { errorText, useBackend, usePlatform, useView } from '../context.tsx';
import { CopySecretButton, PhraseGrid } from './onboarding.tsx';

const AUTO_LOCK_OPTIONS = [1, 5, 10, 15, 30, 60].filter(
  (m) => m >= AUTO_LOCK_MIN_MINUTES && m <= AUTO_LOCK_MAX_MINUTES,
);
const ENV_LABEL: Record<DegenEnv, string> = {
  local: 'Localnet',
  devnet: 'Devnet',
  testnet: 'Testnet',
};

export function Settings() {
  return (
    <div className="wl-stack" data-testid="settings">
      <ScreenHeader mark={`${BRAND.short} Wallet`} title="Settings" />
      <AccountsSection />
      <SecuritySection />
      <NetworkSection />
      <DisplaySection />
      <ResetSection />
    </div>
  );
}

// ------------------------------------------------------------------------------- accounts

function AccountsSection() {
  const view = useView();
  const backend = useBackend();
  const [importOpen, setImportOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mnemonicKeyring = view.accounts.find((a) => a.keyringKind === 'mnemonic')?.keyringId;
  return (
    <NotchedCard title="Accounts">
      <ul className="wl-list">
        {view.accounts.map((a) => (
          <AccountRow key={a.id} account={a} selected={a.id === view.selectedId} />
        ))}
      </ul>
      {error && <Notice tone="danger" title={error} />}
      <div className="wl-actions wl-actions--start">
        {mnemonicKeyring && (
          <Button
            size="sm"
            variant="secondary"
            icon={<Plus size={14} strokeWidth={1.5} />}
            onClick={() => {
              setError(null);
              backend
                .addAccount({ keyringId: mnemonicKeyring })
                .then((id) => backend.selectAccount(id))
                .catch((e: unknown) => setError(errorText(e)));
            }}
            data-testid="add-account"
          >
            Add account
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={() => setImportOpen(true)}>
          Import account
        </Button>
      </div>
      <ImportAccountModal open={importOpen} onClose={() => setImportOpen(false)} />
    </NotchedCard>
  );
}

function AccountRow({ account, selected }: { account: AccountView; selected: boolean }) {
  const backend = useBackend();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(account.name);
  const emoji = useEmojiAddress(account.address);
  return (
    <li className="wl-row wl-row--top">
      <div className="wl-row__main">
        {editing ? (
          <form
            className="wl-inline"
            onSubmit={(e) => {
              e.preventDefault();
              void backend.renameAccount(account.id, name).then(() => setEditing(false));
            }}
          >
            <Input
              label="Account name"
              hideLabel
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={32}
              autoFocus
            />
            <Button size="sm" variant="secondary" type="submit" disabled={!name.trim()}>
              Save
            </Button>
          </form>
        ) : (
          <button
            type="button"
            className="wl-row__title wl-plain"
            onClick={() => setEditing(true)}
            title="Rename"
          >
            {cleanText(account.name)}
          </button>
        )}
        <span className="wl-row__sub dg-mono">
          {shortAddress(account.address)} ·{' '}
          {account.keyringKind === 'mnemonic' ? `phrase #${account.index + 1}` : 'imported key'}
        </span>
        {emoji && <EmojiAddress emoji={emoji} display="short" className="wl-row__emoji" />}
      </div>
      <div className="wl-row__end wl-row__end--row">
        {selected ? (
          <span className="wl-muted">Active</span>
        ) : (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => void backend.selectAccount(account.id)}
            disabled={account.hidden}
          >
            Use
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          icon={
            account.hidden ? (
              <EyeOff size={14} strokeWidth={1.5} />
            ) : (
              <Eye size={14} strokeWidth={1.5} />
            )
          }
          onClick={() => void backend.setAccountHidden(account.id, !account.hidden)}
          disabled={selected && !account.hidden}
          aria-label={account.hidden ? 'Show account' : 'Hide account'}
        >
          {account.hidden ? 'Hidden' : 'Hide'}
        </Button>
      </div>
    </li>
  );
}

function ImportAccountModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const backend = useBackend();
  const [kind, setKind] = useState<'phrase' | 'key'>('phrase');
  const [text, setText] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const close = () => {
    setText('');
    setPassword('');
    setError(null);
    onClose();
  };
  const submit = async () => {
    setError(null);
    let secret: NewSecret;
    try {
      if (kind === 'phrase') {
        const m = normalizeMnemonic(text);
        if (!isValidMnemonic(m)) throw new Error('Enter a valid 12 or 24 word phrase');
        secret = { kind: 'mnemonic', mnemonic: m };
      } else {
        secret = { kind: 'privateKey', privateKey: parsePrivateKey(text) };
      }
    } catch (e) {
      setError(errorText(e));
      return;
    }
    setBusy(true);
    try {
      const id = await backend.importAccount({ secret, password });
      await backend.selectAccount(id);
      close();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open={open}
      onClose={close}
      eyebrow="Import"
      title="Import account"
      footer={
        <div className="wl-actions">
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={!text.trim() || !password}
            onClick={() => void submit()}
          >
            Import
          </Button>
        </div>
      }
    >
      <div className="wl-stack">
        <SegmentedControl
          label="What to import"
          value={kind}
          onChange={(v) => {
            setKind(v);
            setText('');
          }}
          size="sm"
          options={[
            { value: 'phrase', label: 'Secret phrase' },
            { value: 'key', label: 'Private key' },
          ]}
        />
        {kind === 'phrase' ? (
          <Textarea
            label="Secret phrase"
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={3}
            autoComplete="off"
            spellCheck={false}
          />
        ) : (
          <Input
            label="Private key"
            type="password"
            value={text}
            onChange={(e) => setText(e.target.value)}
            autoComplete="off"
            mono
          />
        )}
        <PasswordField label="Wallet password" value={password} onChange={setPassword} />
        {error && <Notice tone="danger" title={error} />}
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------------------- security

function SecuritySection() {
  const view = useView();
  const backend = useBackend();
  const [revealFor, setRevealFor] = useState<AccountView | null>(null);
  const [pwOpen, setPwOpen] = useState(false);
  const keyrings = view.accounts.filter(
    (a, i, all) => all.findIndex((b) => b.keyringId === a.keyringId) === i,
  );
  return (
    <NotchedCard title="Security">
      <div className="wl-stack">
        <Select
          label="Auto-lock"
          value={String(view.settings.autoLockMinutes)}
          onChange={(e) => void backend.updateSettings({ autoLockMinutes: Number(e.target.value) })}
          options={[...new Set([...AUTO_LOCK_OPTIONS, view.settings.autoLockMinutes])]
            .sort((a, b) => a - b)
            .map((m) => ({ value: String(m), label: `After ${m} min idle` }))}
          data-testid="autolock-select"
        />
        <div className="wl-actions wl-actions--start">
          {keyrings.map((a) => (
            <Button key={a.keyringId} size="sm" variant="secondary" onClick={() => setRevealFor(a)}>
              {a.keyringKind === 'mnemonic'
                ? 'Show secret phrase'
                : `Show key of ${cleanText(a.name)}`}
            </Button>
          ))}
          <Button size="sm" variant="ghost" onClick={() => setPwOpen(true)}>
            Change password
          </Button>
          <Button
            size="sm"
            variant="ghost"
            icon={<Lock size={14} strokeWidth={1.5} />}
            onClick={() => void backend.lock()}
            data-testid="lock-now"
          >
            Lock now
          </Button>
        </div>
      </div>
      <RevealModal account={revealFor} onClose={() => setRevealFor(null)} />
      <ChangePasswordModal open={pwOpen} onClose={() => setPwOpen(false)} />
    </NotchedCard>
  );
}

function RevealModal({ account, onClose }: { account: AccountView | null; onClose: () => void }) {
  const backend = useBackend();
  const [password, setPassword] = useState('');
  const [secret, setSecret] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const close = () => {
    setSecret(null);
    setPassword('');
    setError(null);
    onClose();
  };
  const isPhrase = account?.keyringKind === 'mnemonic';
  return (
    <Modal
      open={!!account}
      onClose={close}
      eyebrow="Secret"
      title={isPhrase ? 'Secret phrase' : 'Private key'}
      footer={
        secret ? (
          <Button variant="secondary" onClick={close}>
            Hide and close
          </Button>
        ) : (
          <div className="wl-actions">
            <Button variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={!password}
              onClick={() => {
                if (!account) return;
                setError(null);
                backend
                  .revealSecret(account.keyringId, password)
                  .then((s) => {
                    setSecret(s);
                    setPassword('');
                  })
                  .catch((e: unknown) => setError(errorText(e)));
              }}
            >
              Show
            </Button>
          </div>
        )
      }
    >
      <div className="wl-stack">
        <Notice tone="danger" title="Anyone who sees this controls the wallet">
          Check that nobody watches your screen. Support will never ask for it.
        </Notice>
        {secret ? (
          <>
            {isPhrase ? (
              <PhraseGrid phrase={secret} />
            ) : (
              <p className="dg-mono wl-break wl-secret">{secret}</p>
            )}
            <CopySecretButton secret={secret} label={isPhrase ? 'Copy phrase' : 'Copy key'} />
          </>
        ) : (
          <>
            <PasswordField label="Password" value={password} onChange={setPassword} autoFocus />
            {error && <Notice tone="danger" title={error} />}
          </>
        )}
      </div>
    </Modal>
  );
}

function ChangePasswordModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const backend = useBackend();
  const [oldPw, setOld] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const close = () => {
    setOld('');
    setNext('');
    setConfirm('');
    setError(null);
    onClose();
  };
  const ok = passwordStrength(next).acceptable && next === confirm && !!oldPw;
  return (
    <Modal
      open={open}
      onClose={close}
      eyebrow="Password"
      title="Change password"
      footer={
        <div className="wl-actions">
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!ok}
            loading={busy}
            onClick={() => {
              setBusy(true);
              setError(null);
              backend
                .changePassword(oldPw, next)
                .then(close)
                .catch((e: unknown) => setError(errorText(e)))
                .finally(() => setBusy(false));
            }}
          >
            Change
          </Button>
        </div>
      }
    >
      <div className="wl-stack">
        <PasswordField label="Current password" value={oldPw} onChange={setOld} />
        <PasswordField
          label="New password"
          value={next}
          onChange={setNext}
          showStrength
          autoComplete="new-password"
        />
        <PasswordField
          label="Repeat new password"
          value={confirm}
          onChange={setConfirm}
          autoComplete="new-password"
        />
        {next && confirm && next !== confirm && (
          <p className="wl-muted dg-tone--down">Passwords do not match</p>
        )}
        {error && <Notice tone="danger" title={error} />}
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------------------- network

function NetworkSection() {
  const view = useView();
  const backend = useBackend();
  const platform = usePlatform();
  const node = view.settings.customNode;
  const [custom, setCustom] = useState(!!node);
  const [rest, setRest] = useState(node?.rest ?? '');
  const [api, setApi] = useState(node?.api ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const save = async () => {
    setError(null);
    setSaved(false);
    try {
      if (custom) {
        const origins = [rest, api].filter(Boolean).map((u) => `${new URL(u).origin}/*`);
        if (platform.requestHostAccess && !(await platform.requestHostAccess(origins))) {
          setError('The browser did not allow access to this node');
          return;
        }
        await backend.updateSettings({ customNode: { rest, api: api || null } });
      } else {
        await backend.updateSettings({ customNode: null });
      }
      setSaved(true);
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <NotchedCard title="Network">
      <div className="wl-stack">
        <Select
          label="Network"
          value={view.settings.env}
          onChange={(e) => void backend.updateSettings({ env: e.target.value as DegenEnv })}
          options={ENVS.map((e) => ({
            value: e,
            label: `${ENV_LABEL[e]} · ${e === view.network.env ? view.network.chainId : e}`,
          }))}
          data-testid="env-select"
        />
        <p className="wl-muted dg-mono wl-break">
          {view.network.chainId} · {view.network.rest}
        </p>
        <Switch checked={custom} onChange={setCustom} label="Use my own node" />
        {custom && (
          <>
            <Notice tone="warn" title="A custom node sees your addresses">
              It can also show false balances or refuse transactions. Use only a node you run or
              trust.
            </Notice>
            <Input
              label="REST URL"
              placeholder="https://rest.example.org"
              value={rest}
              onChange={(e) => setRest(e.target.value)}
              mono
              autoComplete="off"
            />
            <Input
              label="Indexer API URL (optional)"
              placeholder="https://api.example.org/v1"
              value={api}
              onChange={(e) => setApi(e.target.value)}
              mono
              autoComplete="off"
            />
          </>
        )}
        {error && <Notice tone="danger" title={error} />}
        {saved && (
          <p className="wl-muted" role="status">
            Saved.
          </p>
        )}
        <Button
          size="sm"
          variant="secondary"
          onClick={() => void save()}
          disabled={custom && !rest}
        >
          Save node
        </Button>
      </div>
    </NotchedCard>
  );
}

// ------------------------------------------------------------------------------- display

function DisplaySection() {
  const view = useView();
  const backend = useBackend();
  const [refreshing, setRefreshing] = useState(false);
  return (
    <NotchedCard title="Display and safety">
      <div className="wl-stack">
        <SegmentedControl<NumberStyle>
          label="Number format"
          value={view.settings.numberStyle}
          onChange={(v) => void backend.updateSettings({ numberStyle: v })}
          size="sm"
          options={[
            { value: 'en', label: '1,234.5' },
            { value: 'eu', label: '1.234,5' },
            { value: 'space', label: '1 234,5' },
          ]}
        />
        <Switch
          checked={view.settings.sound}
          onChange={(v) => {
            setSoundEnabled(v);
            void backend.updateSettings({ sound: v });
          }}
          label="Sound"
        />
        <div className="wl-row">
          <span className="wl-row__main">
            <span className="wl-row__title">Phishing list</span>
            <span className="wl-row__sub">
              {view.blocklistUpdatedAt ? (
                <>
                  Updated <TimeAgo ts={view.blocklistUpdatedAt} suffix=" ago" />
                </>
              ) : (
                'Built-in checks only'
              )}
            </span>
          </span>
          <Button
            size="sm"
            variant="ghost"
            icon={<RefreshCw size={14} strokeWidth={1.5} />}
            loading={refreshing}
            onClick={() => {
              setRefreshing(true);
              void backend
                .refreshBlocklist()
                .catch(() => undefined)
                .finally(() => setRefreshing(false));
            }}
          >
            Refresh
          </Button>
        </div>
      </div>
    </NotchedCard>
  );
}

// ------------------------------------------------------------------------------- reset

function ResetSection() {
  const backend = useBackend();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  return (
    <NotchedCard title="Reset">
      <p className="wl-muted">
        Deletes the encrypted wallet, connected sites and settings from this device.
      </p>
      <Button size="sm" variant="danger" onClick={() => setOpen(true)}>
        Reset wallet
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        eyebrow="Reset"
        title="Reset this wallet"
        description="Without your secret phrase the funds are gone for good. Write it down first."
        footer={
          <div className="wl-actions">
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={text !== 'RESET'}
              onClick={() => {
                setOpen(false);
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
          value={text}
          onChange={(e) => setText(e.target.value)}
          autoComplete="off"
        />
      </Modal>
    </NotchedCard>
  );
}
