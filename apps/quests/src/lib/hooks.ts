/**
 * Server state of the campaign through React Query. Every key carries the session address, so a
 * sign-in or a wallet switch refetches what the server shows for that address.
 */
import { useSession } from '@degen/react';
import type { BadgeView, QuestsMe, QuestsState, QuestView } from '@degen/types';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useQuestsClient } from './context.ts';

export const questKeys = {
  all: ['quests'] as const,
  state: (addr: string | null) => ['quests', 'state', addr] as const,
  leaderboard: (addr: string | null) => ['quests', 'leaderboard', addr] as const,
  referrals: (addr: string | null) => ['quests', 'referrals', addr] as const,
  badges: (addr: string | null) => ['quests', 'badges', addr] as const,
};

export function useSessionAddress(): string | null {
  return useSession().session?.address ?? null;
}

export function useQuestsState() {
  const q = useQuestsClient();
  const addr = useSessionAddress();
  return useQuery({
    queryKey: questKeys.state(addr),
    queryFn: ({ signal }) => q.state(signal),
    refetchInterval: 60_000,
    staleTime: 10_000,
  });
}

export function useLeaderboard() {
  const q = useQuestsClient();
  const addr = useSessionAddress();
  return useQuery({
    queryKey: questKeys.leaderboard(addr),
    queryFn: ({ signal }) => q.leaderboard(100, signal),
    refetchInterval: 60_000,
  });
}

export function useReferrals(enabled: boolean) {
  const q = useQuestsClient();
  const addr = useSessionAddress();
  return useQuery({
    queryKey: questKeys.referrals(addr),
    queryFn: ({ signal }) => q.referrals(signal),
    enabled,
  });
}

const pending = (b: BadgeView[] | undefined) =>
  !!b?.some((x) => x.claim?.status === 'queued' || x.claim?.status === 'sending');

export function useBadges() {
  const q = useQuestsClient();
  const addr = useSessionAddress();
  return useQuery({
    queryKey: questKeys.badges(addr),
    queryFn: ({ signal }) => q.badges(signal),
    // a mint in flight: follow it until it lands
    refetchInterval: (query) => (pending(query.state.data) ? 4000 : false),
  });
}

/** Writes a fresh quest card and profile into the cached state. */
export function patchState(
  qc: QueryClient,
  addr: string | null,
  patch: { quest?: QuestView; me?: QuestsMe },
): void {
  const fresh = patch.quest;
  qc.setQueryData<QuestsState>(questKeys.state(addr), (s) =>
    s
      ? {
          ...s,
          me: patch.me ?? s.me,
          quests: fresh ? s.quests.map((x) => (x.id === fresh.id ? fresh : x)) : s.quests,
        }
      : s,
  );
}

export function useJoin() {
  const q = useQuestsClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (ref: string | null) => q.join(ref),
    onSuccess: () => void qc.invalidateQueries({ queryKey: questKeys.all }),
  });
}

export function useCheckIn() {
  const q = useQuestsClient();
  const qc = useQueryClient();
  const addr = useSessionAddress();
  return useMutation({
    mutationFn: () => q.checkIn(),
    onSuccess: (r) => {
      patchState(qc, addr, { me: r.me });
      void qc.invalidateQueries({ queryKey: questKeys.state(addr) });
      void qc.invalidateQueries({ queryKey: questKeys.leaderboard(addr) });
    },
  });
}

export function useClaimBadge() {
  const q = useQuestsClient();
  const qc = useQueryClient();
  const addr = useSessionAddress();
  return useMutation({
    mutationFn: (id: string) => q.claimBadge(id),
    onSuccess: (b) =>
      qc.setQueryData<BadgeView[]>(questKeys.badges(addr), (list) =>
        list?.map((x) => (x.id === b.id ? b : x)),
      ),
  });
}
