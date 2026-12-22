/**
 * Coin thread (P11 §3): comments and one level of replies, an optional image (media upload),
 * likes, new/top sorting, a DEV badge for the creator and "holds x%" from the holders list,
 * report and delete-own. Writing needs the ADR-036 session (signed right here, no gas).
 * User text renders as plain text only: links are not clickable, nothing is parsed as HTML.
 */
import type { Comment, Holder } from '@degen/types';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  IconButton,
  SegmentedControl,
  Skeleton,
  Textarea,
  TimeAgo,
  cleanMultiline,
  cn,
  formatPct,
  safeHttpUrl,
} from '@degen/ui';
import { Flag, Heart, ImagePlus, Reply, Trash2, X } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import {
  COMMENT_MAX_CHARS,
  buildThread,
  replyParent,
  useComments,
  type ThreadSort,
} from '../../hooks/useComments';
import { useEnsureSession, useMediaUpload } from '../../hooks/useMediaUpload';
import { ACCEPTED_TYPES, checkImageFile } from '../../lib/crop';
import { errorLine } from '../../lib/errors';
import { charCount } from '../../lib/validate';
import { ProfileLink } from '../ProfileLink';
import { ReportDialog } from './ReportDialog';

const ICON = { size: 16, strokeWidth: 1.5 } as const;

/** "holds 1.2%" for addresses in the holders list (module accounts excluded). */
export function holderShares(holders: readonly Holder[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const h of holders) {
    if (h.tags.some((t) => t === 'curve' || t === 'pool' || t === 'module' || t === 'burn'))
      continue;
    out.set(h.address, h.pct);
  }
  return out;
}

function CommentItem({
  c,
  creator,
  shares,
  me,
  onReply,
  onLike,
  onDelete,
  onReport,
  reply,
}: {
  c: Comment;
  creator: string | null;
  shares: Map<string, string>;
  me: string | null;
  onReply: (c: Comment) => void;
  onLike: (c: Comment) => void;
  onDelete: (c: Comment) => void;
  onReport: (c: Comment) => void;
  reply?: boolean;
}) {
  const body = cleanMultiline(c.body);
  const img = safeHttpUrl(c.imageUrl);
  const share = shares.get(c.author);
  return (
    <article
      className={cn('grid gap-2 border-l py-2 pl-3', reply ? 'border-line' : 'border-line-strong')}
      aria-label={`Comment by ${c.authorName ?? c.author}`}
    >
      <header className="flex flex-wrap items-center gap-2 text-13">
        <ProfileLink address={c.author} name={c.authorName} />
        {c.author === creator && <Badge tone="chem">DEV</Badge>}
        {share && c.author !== creator && <Badge tone="olive">holds {formatPct(share, 1)}</Badge>}
        <TimeAgo ts={c.createdAt} className="text-bone-faint" suffix=" ago" />
      </header>
      {body && <p className="m-0 whitespace-pre-line break-words text-14 text-bone">{body}</p>}
      {img && (
        <img
          src={img}
          alt="Image attached to the comment"
          loading="lazy"
          className="max-h-64 max-w-full border border-line object-contain"
        />
      )}
      <div className="flex items-center gap-1">
        <IconButton
          label={c.likedByMe ? 'Unlike' : 'Like'}
          size="sm"
          pressed={c.likedByMe}
          onClick={() => onLike(c)}
        >
          <Heart {...ICON} className={c.likedByMe ? 'text-chem' : undefined} />
        </IconButton>
        <span className="dg-mono min-w-6 text-13 text-bone-dim">{c.likes}</span>
        <IconButton label="Reply" size="sm" onClick={() => onReply(c)}>
          <Reply {...ICON} />
        </IconButton>
        {me === c.author ? (
          <IconButton label="Delete comment" size="sm" onClick={() => onDelete(c)}>
            <Trash2 {...ICON} />
          </IconButton>
        ) : (
          <IconButton label="Report comment" size="sm" onClick={() => onReport(c)}>
            <Flag {...ICON} />
          </IconButton>
        )}
      </div>
    </article>
  );
}

export function Thread({
  ta,
  creator,
  holders,
}: {
  ta: string;
  creator: string | null;
  holders: readonly Holder[];
}) {
  const thread = useComments(ta);
  const { ensure, session, ready } = useEnsureSession();
  const { upload } = useMediaUpload();
  const [sort, setSort] = useState<ThreadSort>('new');
  const [text, setText] = useState('');
  const [image, setImage] = useState<string | null>(null);
  const [replyTo, setReplyTo] = useState<Comment | null>(null);
  const [reporting, setReporting] = useState<Comment | null>(null);
  const [error, setError] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const me = session.matchesWallet ? (session.session?.address ?? null) : null;

  const nodes = useMemo(() => buildThread(thread.comments, sort), [thread.comments, sort]);
  const shares = useMemo(() => holderShares(holders), [holders]);
  const length = charCount(cleanMultiline(text));
  const tooLong = length > COMMENT_MAX_CHARS;

  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await ensure();
      await fn();
    } catch (e) {
      setError(errorLine(e));
    }
  };

  const post = () =>
    run(async () => {
      const body = cleanMultiline(text);
      if (!body && !image) return;
      await thread.post.mutateAsync({
        body,
        imageUrl: image,
        parentId: replyTo ? replyParent(replyTo) : null,
      });
      setText('');
      setImage(null);
      setReplyTo(null);
    });

  const attach = (f: File | undefined) => {
    if (!f) return;
    const why = checkImageFile(f);
    if (why) {
      setError(why);
      return;
    }
    void run(async () => {
      const r = await upload.mutateAsync({ blob: f, filename: f.name || 'image' });
      setImage(r.url);
    });
  };

  const startReply = (c: Comment) => {
    setReplyTo(c);
    box.current?.focus();
  };

  const item = (c: Comment, reply = false) => (
    <CommentItem
      key={c.id}
      c={c}
      creator={creator}
      shares={shares}
      me={me}
      reply={reply}
      onReply={startReply}
      onLike={(x) => void run(() => thread.like.mutateAsync(x.id))}
      onDelete={(x) => void run(() => thread.remove.mutateAsync(x.id))}
      onReport={setReporting}
    />
  );

  return (
    <section aria-label="Thread" className="grid gap-4">
      <div className="grid gap-2">
        {replyTo && (
          <div className="flex items-center justify-between gap-2 text-13 text-bone-dim">
            <span>
              Replying to <ProfileLink address={replyTo.author} name={replyTo.authorName} />
            </span>
            <IconButton label="Cancel reply" size="sm" onClick={() => setReplyTo(null)}>
              <X {...ICON} />
            </IconButton>
          </div>
        )}
        <Textarea
          ref={box}
          label="Add to the thread"
          hideLabel
          rows={3}
          placeholder={ready ? 'Say something…' : 'Sign in with your wallet to post (no gas)'}
          value={text}
          onChange={(e) => setText(e.target.value)}
          error={tooLong ? `Up to ${COMMENT_MAX_CHARS} characters` : undefined}
          hint={`${length}/${COMMENT_MAX_CHARS}`}
        />
        {image && (
          <div className="flex items-center gap-2">
            <img src={image} alt="Attached" className="h-16 w-16 border border-line object-cover" />
            <IconButton label="Remove image" size="sm" onClick={() => setImage(null)}>
              <X {...ICON} />
            </IconButton>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="ghost"
              icon={<ImagePlus {...ICON} />}
              loading={upload.isPending}
              onClick={() => file.current?.click()}
            >
              Image
            </Button>
            <input
              ref={file}
              type="file"
              accept={ACCEPTED_TYPES.join(',')}
              className="sr-only"
              tabIndex={-1}
              aria-hidden
              onChange={(e) => {
                attach(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </div>
          {ready ? (
            <Button
              variant="primary"
              size="sm"
              onClick={() => void post()}
              loading={thread.post.isPending}
              disabled={tooLong || (!text.trim() && !image)}
            >
              {replyTo ? 'Reply' : 'Post'}
            </Button>
          ) : (
            <Button
              variant="primary"
              size="sm"
              onClick={() => void run(async () => undefined)}
              loading={session.isSigningIn}
            >
              Sign in to post
            </Button>
          )}
        </div>
        {error && (
          <p role="alert" className="dg-field__error m-0">
            {error}
          </p>
        )}
      </div>

      <div className="flex items-center justify-between gap-2">
        <span className="text-13 text-bone-faint">
          {thread.comments.length === 1 ? '1 comment' : `${thread.comments.length} comments`}
          {thread.hasMore ? ' so far' : ''}
        </span>
        <SegmentedControl<ThreadSort>
          label="Sort comments"
          size="sm"
          value={sort}
          onChange={setSort}
          options={[
            { value: 'new', label: 'New' },
            { value: 'top', label: 'Top' },
          ]}
        />
      </div>

      {thread.isLoading ? (
        <div className="grid gap-3">
          <Skeleton height={56} />
          <Skeleton height={56} />
        </div>
      ) : thread.error ? (
        <ErrorState
          compact
          message={errorLine(thread.error)}
          onRetry={() => void thread.refetch()}
        />
      ) : nodes.length === 0 ? (
        <EmptyState compact phrase="No comments yet. Start the thread." seed={ta} />
      ) : (
        <div className="grid gap-3">
          {nodes.map((n) => (
            <div key={n.comment.id} className="grid gap-1">
              {item(n.comment)}
              {n.replies.length > 0 && (
                <div className="ml-4 grid gap-1">{n.replies.map((r) => item(r, true))}</div>
              )}
            </div>
          ))}
          {thread.hasMore && (
            <Button variant="ghost" onClick={thread.loadMore} loading={thread.isFetchingNextPage}>
              Load older comments
            </Button>
          )}
        </div>
      )}

      <ReportDialog
        open={reporting !== null}
        what="comment"
        onClose={() => setReporting(null)}
        onSubmit={async ({ reason }) => {
          if (!reporting) return;
          await ensure();
          await thread.report.mutateAsync({ id: reporting.id, reason });
        }}
      />
    </section>
  );
}
