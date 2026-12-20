/**
 * Building blocks of the wallet screens, composed only from `@degen/ui` parts and tokens.
 */
import { useEffect, useId, useState, type ReactNode } from 'react';
import QRCode from 'qrcode';
import { Link } from '@tanstack/react-router';
import {
  AlertTriangle,
  ArrowLeft,
  Eye,
  EyeOff,
  Info,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { DENOM } from '@degen/config';
import type { DecodedMsg as SdkDecodedMsg, DecodedField } from '@degen/sdk/decode';
import {
  Badge,
  Checkbox,
  EmojiAddress,
  Eyebrow,
  IconButton,
  Input,
  MAW_COLORS,
  NotchedCard,
  TxReview,
  cleanText,
  cn,
  type DecodedMsg as UiDecodedMsg,
  type MsgRisk,
} from '@degen/ui';
import type { BalanceChange } from '../balance-changes.ts';
import type { PreparedTxView } from '../backend.ts';
import { passwordStrength } from '../password.ts';
import type { OriginCheck } from '../phishing.ts';
import type { RiskFinding, TxAssessment } from '../risk.ts';
import { emojiOf, leadingAddress } from './address.tsx';
import { DenomAmount } from './format.tsx';

// --------------------------------------------------------------------------------- headings

export function ScreenHeader({
  mark,
  title,
  action,
  back,
}: {
  /** eyebrow above the title (plain words, no stencil brackets) */
  mark?: string;
  title: ReactNode;
  action?: ReactNode;
  /** a back arrow to Home for screens outside the tab bar (Receive, Names, Sites) */
  back?: boolean;
}) {
  return (
    <header className="wl-head">
      {back && (
        <Link to="/" className="wl-head__back" aria-label="Back to Home">
          <ArrowLeft size={18} strokeWidth={1.5} aria-hidden />
        </Link>
      )}
      <div className="wl-head__text">
        {mark && <Eyebrow className="wl-head__mark">{mark}</Eyebrow>}
        <h1 className="wl-head__title">{title}</h1>
      </div>
      {action && <div className="wl-head__action">{action}</div>}
    </header>
  );
}

export function Notice({
  tone,
  title,
  children,
  role,
}: {
  tone: 'danger' | 'warn' | 'info';
  title: ReactNode;
  children?: ReactNode;
  role?: 'alert' | 'note';
}) {
  return (
    <div
      className={cn('wl-notice', `wl-notice--${tone}`)}
      role={role ?? (tone === 'info' ? 'note' : 'alert')}
    >
      {tone === 'info' ? (
        <Info size={16} strokeWidth={1.5} aria-hidden className="wl-notice__icon" />
      ) : (
        <AlertTriangle size={16} strokeWidth={1.5} aria-hidden className="wl-notice__icon" />
      )}
      <div>
        <p className="wl-notice__title">{title}</p>
        {children && <div className="wl-notice__body">{children}</div>}
      </div>
    </div>
  );
}

// --------------------------------------------------------------------------------- origin

const LEVEL_TEXT: Record<OriginCheck['level'], string> = {
  official: 'Official site of this network',
  unknown: 'Third-party site. Check the address before you approve',
  suspicious: 'This address looks like an official site but is not',
  blocked: 'Known phishing site',
};

/** The requesting origin, large, with the OFFICIAL badge or a phishing warning (P08 §1). */
export function OriginHeader({ check }: { check: OriginCheck }) {
  const tone = check.level === 'official' ? 'ok' : check.level === 'unknown' ? 'plain' : 'bad';
  return (
    <div className={cn('wl-origin', `wl-origin--${tone}`)}>
      <div className="wl-origin__row">
        {check.level === 'official' ? (
          <ShieldCheck size={20} strokeWidth={1.5} aria-hidden />
        ) : check.level === 'unknown' ? null : (
          <ShieldAlert size={20} strokeWidth={1.5} aria-hidden />
        )}
        <span className="wl-origin__host" data-testid="request-origin">
          {cleanText(check.host || check.origin)}
        </span>
        {check.level === 'official' && <Badge tone="bone">OFFICIAL</Badge>}
        {check.level === 'blocked' && <Badge tone="down">BLOCKED</Badge>}
        {check.level === 'suspicious' && <Badge tone="wait">LOOK-ALIKE</Badge>}
      </div>
      <p className="wl-origin__full dg-mono">{cleanText(check.origin)}</p>
      <p className="wl-origin__level">{LEVEL_TEXT[check.level]}</p>
      {check.reasons.length > 0 && (
        <ul className="wl-origin__reasons">
          {check.reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

// --------------------------------------------------------------------------------- risk

/** Danger findings as a red banner with the confirmation checkbox; warnings in amber. */
export function RiskPanel({
  findings,
  requiresAck,
  acknowledged,
  onAcknowledge,
  ackLabel = 'I understand the risk and still want to sign',
}: {
  findings: Array<Pick<RiskFinding, 'risk' | 'reason'>>;
  requiresAck: boolean;
  acknowledged: boolean;
  onAcknowledge: (v: boolean) => void;
  ackLabel?: string;
}) {
  const danger = findings.filter((f) => f.risk === 'danger');
  const warn = findings.filter((f) => f.risk === 'warn');
  if (danger.length === 0 && warn.length === 0 && !requiresAck) return null;
  return (
    <div className="wl-stack" data-testid="risk-panel">
      {danger.length > 0 && (
        <Notice tone="danger" title="Danger: read before you sign">
          <ul>
            {danger.map((f, i) => (
              <li key={`${f.reason}-${i}`}>{f.reason}</li>
            ))}
          </ul>
        </Notice>
      )}
      {warn.length > 0 && (
        <Notice tone="warn" title="Check this">
          <ul>
            {warn.map((f, i) => (
              <li key={`${f.reason}-${i}`}>{f.reason}</li>
            ))}
          </ul>
        </Notice>
      )}
      {requiresAck && (
        <Checkbox
          checked={acknowledged}
          onChange={onAcknowledge}
          label={ackLabel}
          data-testid="risk-ack"
        />
      )}
    </div>
  );
}

// --------------------------------------------------------------------------------- tx review

const RISK_MAP: Record<SdkDecodedMsg['risk'], MsgRisk> = {
  normal: 'low',
  warn: 'medium',
  danger: 'high',
};

function FieldValue({ field }: { field: DecodedField }) {
  const mono =
    field.kind === 'address' ||
    field.kind === 'amount' ||
    field.kind === 'bytes' ||
    field.kind === 'number';
  // An account address also shows its emoji form, so a recipient can be checked at a glance
  // against the emoji address the user was given (02 §8.1).
  const emoji = field.kind === 'address' ? emojiOf(leadingAddress(field.value)) : null;
  return (
    <span className="wl-field-value">
      <span className={cn(mono && 'dg-mono', 'wl-break')}>{field.value}</span>
      {emoji && (
        <EmojiAddress emoji={emoji} display="short" copy={false} className="wl-field-emoji" />
      )}
    </span>
  );
}

/** SDK decode output → the `TxReview` rows of `@degen/ui`. */
export function toReviewMessages(decoded: readonly SdkDecodedMsg[]): UiDecodedMsg[] {
  return decoded.map((m) => ({
    typeUrl: m.typeUrl,
    title: m.known ? m.title : null,
    risk: m.known ? RISK_MAP[m.risk] : 'unknown',
    fields: [
      ...(m.known ? [{ label: 'What', value: <span>{m.summary}</span> }] : []),
      ...m.fields.map((f) => ({ label: f.label, value: <FieldValue field={f} /> })),
      ...(m.riskReason
        ? [{ label: 'Risk', value: <span className="dg-tone--wait">{m.riskReason}</span> }]
        : []),
    ],
  }));
}

export function BalanceChanges({ changes }: { changes: BalanceChange[] }) {
  if (changes.length === 0) {
    return <p className="wl-muted">No balance changes besides the network fee.</p>;
  }
  return (
    <ul className="wl-changes" data-testid="balance-changes">
      {changes.map((c) => {
        const neg = c.amount.startsWith('-');
        return (
          <li key={c.denom} className="wl-changes__row">
            <DenomAmount denom={c.denom} amount={c.amount} signed tone={neg ? 'down' : 'up'} />
          </li>
        );
      })}
    </ul>
  );
}

/** "Simulation failed: <reason>", without repeating the prefix when the reason already has it. */
export function simulateTitle(reason: string): string {
  return /^simulation failed/i.test(reason.trim()) ? reason.trim() : `Simulation failed: ${reason}`;
}

/** Review block of a prepared tx: what it does, simulated balance changes, fee, risk. */
export function TxDetails({
  prepared,
  acknowledged,
  onAcknowledge,
}: {
  prepared: PreparedTxView;
  acknowledged: boolean;
  onAcknowledge: (v: boolean) => void;
}) {
  const feeCoin = prepared.fee.amount[0];
  return (
    <div className="wl-stack">
      <RiskPanel
        findings={prepared.assessment.findings}
        requiresAck={prepared.assessment.requiresAck}
        acknowledged={acknowledged}
        onAcknowledge={onAcknowledge}
      />
      <TxReview
        messages={toReviewMessages(prepared.decoded)}
        fee={
          feeCoin ? { amount: feeCoin.amount, denom: feeCoin.denom, gas: prepared.fee.gas } : null
        }
        memo={prepared.memo}
      />
      <NotchedCard title="Simulated balance change">
        {prepared.simulateError ? (
          <Notice tone="danger" title={simulateTitle(prepared.simulateError.title)}>
            {prepared.simulateError.hint || 'The network would reject this transaction.'}
          </Notice>
        ) : (
          <BalanceChanges changes={prepared.balanceChanges} />
        )}
        {prepared.lowGas && (
          <Notice tone="warn" title="Gas limit below the simulated use">
            The site set a gas limit lower than the simulation used. The tx may run out of gas.
          </Notice>
        )}
        {prepared.gasUsed !== null && (
          <p className="wl-muted dg-mono">
            gas used {prepared.gasUsed} · limit {prepared.fee.gas}
            {feeCoin && feeCoin.denom !== DENOM.base ? ` · fee in ${feeCoin.denom}` : ''}
          </p>
        )}
      </NotchedCard>
    </div>
  );
}

/** Danger findings that block the approve button until acknowledged. */
export function needsAck(a: Pick<TxAssessment, 'requiresAck'>, acknowledged: boolean): boolean {
  return a.requiresAck && !acknowledged;
}

// --------------------------------------------------------------------------------- password

export function PasswordField({
  label,
  value,
  onChange,
  showStrength,
  autoFocus,
  error,
  autoComplete = 'current-password',
  testId,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  showStrength?: boolean;
  autoFocus?: boolean;
  error?: string | null;
  autoComplete?: string;
  testId?: string;
}) {
  const [visible, setVisible] = useState(false);
  const s = showStrength && value ? passwordStrength(value) : null;
  const meterId = useId();
  return (
    <div className="wl-stack wl-stack--tight">
      <Input
        label={label}
        type={visible ? 'text' : 'password'}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete={autoComplete}
        autoFocus={autoFocus}
        error={error ?? undefined}
        spellCheck={false}
        aria-describedby={s ? meterId : undefined}
        data-testid={testId}
        suffix={
          <IconButton
            label={visible ? 'Hide password' : 'Show password'}
            onClick={() => setVisible((v) => !v)}
            size="sm"
          >
            {visible ? <EyeOff size={16} strokeWidth={1.5} /> : <Eye size={16} strokeWidth={1.5} />}
          </IconButton>
        }
      />
      {s && (
        <div id={meterId} className="wl-meter" data-score={s.score} aria-live="polite">
          <div className="wl-meter__bars" aria-hidden>
            {[0, 1, 2, 3].map((i) => (
              <span
                key={i}
                className={cn('wl-meter__bar', i < Math.max(1, s.score) && 'wl-meter__bar--on')}
              />
            ))}
          </div>
          <span className="wl-meter__label">
            {s.label}
            {s.hint ? ` · ${s.hint}` : ''}
          </span>
        </div>
      )}
    </div>
  );
}

// --------------------------------------------------------------------------------- QR

/** QR code of a text, rendered to an SVG data URL (no innerHTML). */
export function QrCode({
  text,
  size = 200,
  label,
}: {
  text: string;
  size?: number;
  label: string;
}) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    QRCode.toString(text, {
      type: 'svg',
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: MAW_COLORS.ink, light: MAW_COLORS.white },
    })
      .then((svg) => live && setSrc(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`))
      .catch(() => live && setSrc(null));
    return () => {
      live = false;
    };
  }, [text]);
  return (
    <div className="wl-qr" style={{ width: size, height: size }}>
      {src && <img src={src} width={size} height={size} alt={label} />}
    </div>
  );
}
