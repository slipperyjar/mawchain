/**
 * dApp request windows (P08 §2.10): connect, sign tx, sign doc, sign message (ADR-036). The origin
 * is shown large; blocked or look-alike origins and danger findings need an explicit checkbox.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Clock } from 'lucide-react';
import {
  Button,
  EmojiAddress,
  Eyebrow,
  NotchedCard,
  SkeletonText,
  TxReview,
  cleanMultiline,
  cleanText,
  shortAddress,
  useNow,
} from '@degen/ui';
import type { RequestView } from '../../backend.ts';
import { useEmojiAddress } from '../address.tsx';
import { Notice, OriginHeader, RiskPanel, TxDetails, toReviewMessages } from '../components.tsx';
import { errorText, useAccount, useBackend, usePlatform, useView } from '../context.tsx';

/** Pending requests (optionally of one origin), oldest first; closes the window when empty. */
export function RequestQueue({ origin, idle }: { origin?: string; idle?: ReactNode }) {
  const view = useView();
  const platform = usePlatform();
  const requests = view.requests
    .filter((r) => !origin || r.origin === origin)
    .sort((a, b) => a.createdAt - b.createdAt);
  const [hadRequests, setHad] = useState(false);
  useEffect(() => {
    if (requests.length > 0) setHad(true);
    else if (hadRequests && platform.variant === 'window' && !origin) platform.close?.();
  }, [requests.length, hadRequests, platform, origin]);
  const first = requests[0];
  if (!first) {
    return (
      <>
        {idle ?? (
          <NotchedCard>
            <p className="wl-muted" role="status">
              No pending requests.
            </p>
          </NotchedCard>
        )}
      </>
    );
  }
  return (
    <div className="wl-stack" data-testid="request-queue">
      {requests.length > 1 && <Eyebrow>{`Request 1 of ${requests.length}`}</Eyebrow>}
      <RequestCard key={first.id} request={first} />
    </div>
  );
}

function SignInEmoji({ address }: { address: string }) {
  const emoji = useEmojiAddress(address);
  return emoji ? <EmojiAddress emoji={emoji} display="short" copy={false} /> : null;
}

function Expiry({ at }: { at: number }) {
  const now = useNow(1000);
  const left = Math.max(0, Math.floor((at - now) / 1000));
  const m = Math.floor(left / 60);
  const s = String(left % 60).padStart(2, '0');
  return (
    <span className="wl-expiry dg-mono">
      <Clock size={12} strokeWidth={1.5} aria-hidden /> expires in {m}:{s}
    </span>
  );
}

const TITLES: Record<RequestView['payload']['kind'], string> = {
  connect: 'Connect request',
  tx: 'Transaction request',
  signDirect: 'Signature request',
  arbitrary: 'Message signature',
};

function RequestCard({ request }: { request: RequestView }) {
  const backend = useBackend();
  const account = useAccount();
  const accountEmoji = useEmojiAddress(account?.address);
  const [ack, setAck] = useState(false);
  const [originAck, setOriginAck] = useState(false);
  const [busy, setBusy] = useState<'approve' | 'reject' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const p = request.payload;
  const riskyOrigin =
    request.originCheck.level === 'blocked' || request.originCheck.level === 'suspicious';

  let body: ReactNode;
  let requiresAck = false;
  let canApprove = true;
  let approveLabel = 'Sign';

  if (p.kind === 'connect') {
    approveLabel = 'Connect';
    body = (
      <NotchedCard title="This site wants to">
        <ul className="wl-bullets">
          <li>See your address and balances</li>
          <li>Ask you to sign transactions and messages. Each one waits for your approval</li>
        </ul>
        {account && (
          <div className="wl-connect-acct">
            <span className="wl-label">Account</span>
            <span className="wl-connect-acct__name">{cleanText(account.name)}</span>
            <span className="dg-mono wl-muted">{shortAddress(account.address)}</span>
            {accountEmoji && <EmojiAddress emoji={accountEmoji} display="short" copy={false} />}
          </div>
        )}
      </NotchedCard>
    );
  } else if (p.kind === 'tx') {
    if (p.error) {
      canApprove = false;
      body = (
        <Notice tone="danger" title="Cannot prepare this transaction">
          {p.error}
        </Notice>
      );
    } else if (!p.prepared) {
      canApprove = false;
      body = (
        <div className="wl-stack" role="status">
          <p className="wl-muted">Decoding and simulating…</p>
          <SkeletonText lines={4} />
        </div>
      );
    } else {
      requiresAck = p.prepared.assessment.requiresAck;
      canApprove = p.prepared.simulateError === null;
      body = <TxDetails prepared={p.prepared} acknowledged={ack} onAcknowledge={setAck} />;
    }
  } else if (p.kind === 'signDirect') {
    requiresAck = p.assessment.requiresAck;
    canApprove = !p.error;
    const feeCoin = p.fee?.amount[0];
    body = (
      <div className="wl-stack">
        {p.error && (
          <Notice tone="danger" title="Cannot sign this document">
            {p.error}
          </Notice>
        )}
        <RiskPanel
          findings={p.assessment.findings}
          requiresAck={requiresAck}
          acknowledged={ack}
          onAcknowledge={setAck}
        />
        <TxReview
          messages={toReviewMessages(p.decoded)}
          fee={
            feeCoin && p.fee
              ? { amount: feeCoin.amount, denom: feeCoin.denom, gas: p.fee.gas }
              : null
          }
          memo={p.memo}
        />
        <p className="wl-muted">
          The site broadcasts this transaction itself. It was not simulated by the wallet.
        </p>
      </div>
    );
  } else {
    requiresAck = p.assessment.requiresAck;
    const findings = p.assessment.reasons.map((reason) => ({ risk: p.assessment.risk, reason }));
    body = (
      <div className="wl-stack">
        <RiskPanel
          findings={findings}
          requiresAck={requiresAck}
          acknowledged={ack}
          onAcknowledge={setAck}
        />
        {p.assessment.kind === 'sign-in' && p.assessment.signIn ? (
          <NotchedCard title="Sign in">
            <dl className="dg-kv">
              <div className="dg-kv__row">
                <dt>Site</dt>
                <dd className="dg-mono">{p.assessment.signIn.host}</dd>
              </div>
              <div className="dg-kv__row">
                <dt>Address</dt>
                <dd className="wl-field-value">
                  <span className="dg-mono wl-break">{p.assessment.signIn.address}</span>
                  <SignInEmoji address={p.assessment.signIn.address} />
                </dd>
              </div>
              <div className="dg-kv__row">
                <dt>Issued</dt>
                <dd className="dg-mono">{p.assessment.signIn.issued}</dd>
              </div>
            </dl>
            <p className="wl-muted">Signing in costs nothing and moves no funds.</p>
          </NotchedCard>
        ) : (
          <NotchedCard title="Message">
            <p className="wl-muted">
              Signing a message moves no funds, but the site may use it as proof that you agreed.
            </p>
          </NotchedCard>
        )}
        <pre className="wl-message dg-mono" data-testid="sign-message">
          {cleanMultiline(p.data)}
        </pre>
      </div>
    );
  }

  const blockedByAck = (requiresAck && !ack) || (riskyOrigin && !originAck);

  const approve = async () => {
    setBusy('approve');
    setError(null);
    try {
      await backend.approveRequest(request.id, { acknowledged: ack || originAck });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };
  const reject = async () => {
    setBusy('reject');
    try {
      await backend.rejectRequest(request.id);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="wl-stack" data-testid={`request-${p.kind}`}>
      <div className="wl-request-head">
        <Eyebrow>{TITLES[p.kind]}</Eyebrow>
        <Expiry at={request.expiresAt} />
      </div>
      <OriginHeader check={request.originCheck} />
      {riskyOrigin && (
        <RiskPanel
          findings={[{ risk: 'danger', reason: 'This site may try to steal your funds' }]}
          requiresAck
          acknowledged={originAck}
          onAcknowledge={setOriginAck}
          ackLabel="I checked the address and trust this site"
        />
      )}
      {body}
      {error && <Notice tone="danger" title={error} />}
      <div className="wl-actions wl-actions--sticky">
        <Button
          variant="ghost"
          onClick={() => void reject()}
          loading={busy === 'reject'}
          disabled={busy !== null}
          data-testid="request-reject"
        >
          Reject
        </Button>
        <Button
          variant="primary"
          onClick={() => void approve()}
          loading={busy === 'approve'}
          disabled={busy !== null || !canApprove || blockedByAck}
          data-testid="request-approve"
        >
          {approveLabel}
        </Button>
      </div>
    </div>
  );
}
