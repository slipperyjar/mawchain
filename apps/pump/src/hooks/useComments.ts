/**
 * Token thread (P11 §3): cursor pages of `/v1/comments?ta=` (newest first), refreshed every 15 s
 * (the API has no comment channel), posting, likes, deletes and reports. Writes need the ADR-036
 * session cookie (02 §6); the server sanitizes and rate-limits.
 */
import { useDegen } from '@degen/react';
import type { ReportReason } from '@degen/sdk';
import type { Comment, Page } from '@degen/types';
import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
  type InfiniteData,
} from '@tanstack/react-query';
import { useMemo } from 'react';

export const COMMENT_MAX_CHARS = 500;
const PAGE = 50;
export type ThreadSort = 'new' | 'top';

export interface ThreadNode {
  comment: Comment;
  replies: Comment[];
}

/** Numeric ids as strings: compare by length, then digits. */
function idOrder(a: string, b: string): number {
  return a.length - b.length || (a > b ? 1 : a < b ? -1 : 0);
}

/**
 * One nesting level: roots newest first (or by likes for `top`), replies under their root in
 * time order. A reply whose root is not loaded yet is shown as a root.
 */
export function buildThread(comments: readonly Comment[], sort: ThreadSort): ThreadNode[] {
  const byId = new Map(comments.map((c) => [c.id, c]));
  const roots: Comment[] = [];
  const replies = new Map<string, Comment[]>();
  for (const c of comments) {
    if (c.parentId && byId.has(c.parentId)) {
      const list = replies.get(c.parentId) ?? [];
      list.push(c);
      replies.set(c.parentId, list);
    } else roots.push(c);
  }
  const newest = (a: Comment, b: Comment) => b.createdAt - a.createdAt || idOrder(b.id, a.id);
  roots.sort(sort === 'top' ? (a, b) => b.likes - a.likes || newest(a, b) : newest);
  return roots.map((comment) => ({
    comment,
    replies: (replies.get(comment.id) ?? []).sort((a, b) => a.createdAt - b.createdAt),
  }));
}

/** Replies stay one level deep: answering a reply attaches to its root. */
export function replyParent(target: Comment): string {
  return target.parentId ?? target.id;
}

export const commentsKey = (ta: string) => ['pump', 'comments', ta] as const;

export function useComments(ta: string | null) {
  const { api } = useDegen();
  const qc = useQueryClient();
  const key = commentsKey(ta ?? '');
  const query = useInfiniteQuery({
    queryKey: key,
    queryFn: ({ pageParam, signal }) =>
      api.comments(ta as string, { cursor: pageParam, limit: PAGE }, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
    enabled: !!ta,
    refetchInterval: 15_000,
  });
  const comments = useMemo(() => {
    const seen = new Set<string>();
    return (query.data?.pages ?? [])
      .flatMap((p) => p.items)
      .filter((c) => (seen.has(c.id) ? false : (seen.add(c.id), true)));
  }, [query.data]);

  const patch = (fn: (items: Comment[]) => Comment[]) =>
    qc.setQueryData<InfiniteData<Page<Comment>, string | null>>(key, (prev) =>
      prev ? { ...prev, pages: prev.pages.map((p) => ({ ...p, items: fn(p.items) })) } : prev,
    );

  const post = useMutation({
    mutationFn: (b: { body: string; imageUrl: string | null; parentId: string | null }) =>
      api.postComment({ ta: ta as string, ...b }),
    onSuccess: (c) =>
      qc.setQueryData<InfiniteData<Page<Comment>, string | null>>(key, (prev) => {
        if (!prev) return prev;
        const [first, ...rest] = prev.pages;
        if (!first) return prev;
        return { ...prev, pages: [{ ...first, items: [c, ...first.items] }, ...rest] };
      }),
  });
  const like = useMutation({
    mutationFn: (id: string) => api.likeComment(id),
    onSuccess: (c) => patch((items) => items.map((x) => (x.id === c.id ? c : x))),
  });
  const remove = useMutation({
    mutationFn: async (id: string) => {
      await api.deleteComment(id);
      return id;
    },
    onSuccess: (id) => patch((items) => items.filter((x) => x.id !== id)),
  });
  const report = useMutation({
    mutationFn: (r: { id: string; reason: ReportReason }) =>
      api.report({ kind: 'comment', id: r.id, reason: r.reason }),
  });

  return {
    ...query,
    comments,
    post,
    like,
    remove,
    report,
    loadMore: () => void query.fetchNextPage(),
    hasMore: query.hasNextPage,
  };
}
