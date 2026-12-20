/** Report a token to moderators (02 §11): needs an ADR-036 session. */
import { useState } from 'react';
import type { ReportReason } from '@degen/sdk';
import { useDegen, useSession } from '@degen/react';
import { Button, Modal, Select, Textarea, cleanMultiline, toast } from '@degen/ui';
import { errorText } from '../../lib/errors';
import { useConnectModal } from '../../shell/connect';

const REASONS: Array<{ value: ReportReason; label: string }> = [
  { value: 'scam', label: 'Scam or rug' },
  { value: 'impersonation', label: 'Impersonation' },
  { value: 'nsfw', label: 'NSFW content' },
  { value: 'spam', label: 'Spam' },
  { value: 'other', label: 'Other' },
];

export const MAX_REPORT_NOTE = 500;

export function ReportDialog({
  ta,
  symbol,
  open,
  onClose,
}: {
  ta: string;
  symbol: string;
  open: boolean;
  onClose: () => void;
}) {
  const { api } = useDegen();
  const s = useSession();
  const showConnect = useConnectModal((m) => m.show);
  const [reason, setReason] = useState<ReportReason>('scam');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const signedIn = s.isSignedIn && s.matchesWallet;

  const submit = async () => {
    setBusy(true);
    try {
      const clean = cleanMultiline(note, MAX_REPORT_NOTE);
      await api.report({ kind: 'token', id: ta, reason, note: clean || undefined });
      toast.success('Report sent. Moderators review the queue.');
      setNote('');
      onClose();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  let action;
  if (signedIn)
    action = (
      <Button variant="danger" block loading={busy} onClick={() => void submit()}>
        Send report
      </Button>
    );
  else if (s.canSignIn)
    action = (
      <Button
        variant="primary"
        block
        loading={s.isSigningIn}
        onClick={() => void s.signIn().catch((e: unknown) => toast.error(errorText(e)))}
      >
        Sign in to report
      </Button>
    );
  else
    action = (
      <Button variant="primary" block onClick={showConnect}>
        Connect wallet
      </Button>
    );

  return (
    <Modal
      open={open}
      onClose={onClose}
      eyebrow="[ REPORT ]"
      title={`Report ${symbol}`}
      description="Moderators can hide tokens that break the rules. Reports need a signed-in wallet."
      dismissible={!busy}
      footer={action}
    >
      <div className="grid gap-3">
        <Select
          label="Reason"
          value={reason}
          onChange={(e) => setReason(e.target.value as ReportReason)}
          options={REASONS}
        />
        <Textarea
          label="Details (optional)"
          value={note}
          maxLength={MAX_REPORT_NOTE}
          rows={3}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
    </Modal>
  );
}
