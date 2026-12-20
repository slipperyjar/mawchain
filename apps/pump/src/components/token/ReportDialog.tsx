/**
 * Report a coin or a comment to moderators (02 §11). Reports are rate-limited by the API; a coin
 * reported as NSFW is hidden on this browser's board right away (when "Hide NSFW" is on).
 */
import type { ReportReason } from '@degen/sdk';
import { Button, Modal, SegmentedControl, Textarea, cleanMultiline } from '@degen/ui';
import { useState } from 'react';
import { errorLine } from '../../lib/errors';

export const REPORT_REASONS: Array<{ value: ReportReason; label: string }> = [
  { value: 'scam', label: 'Scam' },
  { value: 'nsfw', label: 'NSFW' },
  { value: 'impersonation', label: 'Impersonation' },
  { value: 'spam', label: 'Spam' },
  { value: 'other', label: 'Other' },
];

export function ReportDialog({
  open,
  what,
  onClose,
  onSubmit,
}: {
  open: boolean;
  /** "coin" or "comment" */
  what: string;
  onClose: () => void;
  onSubmit: (r: { reason: ReportReason; note?: string }) => Promise<void>;
}) {
  const [reason, setReason] = useState<ReportReason>('scam');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const close = () => {
    setNote('');
    setError(null);
    setDone(false);
    onClose();
  };
  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      const clean = cleanMultiline(note).slice(0, 500);
      await onSubmit({ reason, ...(clean ? { note: clean } : {}) });
      setDone(true);
    } catch (e) {
      setError(errorLine(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={close}
      eyebrow="[ REPORT ]"
      title={`Report this ${what}`}
      description="Moderators review reports. The chain itself is not censored; hiding affects this site only."
      size="sm"
      dismissible={!busy}
      footer={
        done ? (
          <div className="flex justify-end">
            <Button onClick={close}>Close</Button>
          </div>
        ) : (
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={close} disabled={busy}>
              Cancel
            </Button>
            <Button variant="danger" onClick={() => void send()} loading={busy}>
              Send report
            </Button>
          </div>
        )
      }
    >
      {done ? (
        <p role="status" className="m-0 text-14 text-bone-dim">
          Report sent. Thanks for keeping the trench clean.
        </p>
      ) : (
        <div className="grid gap-4">
          <SegmentedControl
            label="Reason"
            size="sm"
            value={reason}
            onChange={setReason}
            options={REPORT_REASONS}
            className="flex-wrap"
          />
          <Textarea
            label="Note (optional)"
            rows={3}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            showCount
            maxLength={500}
          />
          {error && (
            <p role="alert" className="dg-field__error m-0">
              {error}
            </p>
          )}
        </div>
      )}
    </Modal>
  );
}
