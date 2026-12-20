/**
 * Validators and governance (P09 §1): the validator table, a validator's details with its signed /
 * missed map of the last 100 blocks, and proposals through the chain REST (x/gov v1) with their
 * messages decoded like txs.
 */
import { BECH32, DENOM } from '@degen/config';
import { useNetworkStatus } from '@degen/react';
import { addressBytes, cleanText, decodeMsgJson, isValoper, toBech32 } from '@degen/sdk';
import type { ValidatorInfo } from '@degen/types';
import {
  Amount,
  Badge,
  MonoValue,
  Tooltip,
  cleanMultiline,
  formatAbsoluteTime,
  formatBps,
  formatPct,
  mulDec,
  safeHttpUrl,
  type Column,
} from '@degen/ui';
import {
  Addr,
  CardLine,
  InLink,
  KV,
  LoadError,
  Loading,
  NotFound,
  PageHead,
  Rows,
  Section,
} from '../components/kit';
import { DecodedMessages } from '../components/messages';
import { proposalStatusLabel, splitAny, type Proposal, type Tally } from '../lib/chain';
import {
  UPTIME_BLOCKS,
  useProposal,
  useProposals,
  useValidatorChain,
  useValidatorList,
} from '../lib/queries';

function StatusBadge({ v }: { v: Pick<ValidatorInfo, 'jailed' | 'status'> }) {
  if (v.jailed) return <Badge tone="down">JAILED</Badge>;
  return <Badge tone={v.status === 'bonded' ? 'olive' : 'wait'}>{v.status.toUpperCase()}</Badge>;
}

const VALIDATOR_COLUMNS: Array<Column<ValidatorInfo>> = [
  {
    id: 'rank',
    header: '#',
    width: '48px',
    cell: (_v, i) => <MonoValue tone="faint">{i + 1}</MonoValue>,
  },
  {
    id: 'moniker',
    header: 'Moniker',
    width: 'minmax(180px, 2fr)',
    cell: (v) => (
      <InLink to={`/validator/${v.operator}`}>{cleanText(v.moniker, 40) || 'Unnamed'}</InLink>
    ),
  },
  {
    id: 'power',
    header: 'Voting power',
    width: 'minmax(150px, 1fr)',
    align: 'right',
    cell: (v) => (
      <Amount
        value={v.votingPower}
        decimals={DENOM.exponent}
        symbol={null}
        format={{ compact: true }}
      />
    ),
  },
  {
    id: 'commission',
    header: 'Commission',
    width: '110px',
    align: 'right',
    hideOnMobile: true,
    cell: (v) => <MonoValue>{formatBps(v.commissionBps, 2)}</MonoValue>,
  },
  {
    id: 'uptime',
    header: 'Uptime',
    width: '90px',
    align: 'right',
    cell: (v) => <MonoValue>{formatPct(v.uptimePct, 2)}</MonoValue>,
  },
  { id: 'status', header: 'Status', width: '110px', cell: (v) => <StatusBadge v={v} /> },
];

function validatorCard(v: ValidatorInfo) {
  return (
    <>
      <div className="flex items-center justify-between pb-1">
        <InLink to={`/validator/${v.operator}`}>{cleanText(v.moniker, 40) || 'Unnamed'}</InLink>
        <StatusBadge v={v} />
      </div>
      <CardLine label="Voting power">
        <Amount
          value={v.votingPower}
          decimals={DENOM.exponent}
          symbol={null}
          format={{ compact: true }}
        />
      </CardLine>
      <CardLine label="Commission">
        <MonoValue>{formatBps(v.commissionBps, 2)}</MonoValue>
      </CardLine>
      <CardLine label="Uptime">
        <MonoValue>{formatPct(v.uptimePct, 2)}</MonoValue>
      </CardLine>
    </>
  );
}

const byPower = (a: ValidatorInfo, b: ValidatorInfo) => {
  const x = BigInt(a.votingPower);
  const y = BigInt(b.votingPower);
  return x === y ? 0 : x > y ? -1 : 1;
};

export function ValidatorsPage() {
  const q = useValidatorList();
  const rows = q.data ? [...q.data].sort(byPower) : undefined;
  return (
    <>
      <PageHead
        mark="Validators"
        title="Validators"
        sub={rows ? `${rows.length} validators` : undefined}
      />
      <Section flush>
        <Rows
          label="Validators"
          rows={rows}
          rowKey={(v) => v.operator}
          columns={VALIDATOR_COLUMNS}
          card={validatorCard}
          loading={q.isLoading}
          error={q.error}
          onRetry={() => void q.refetch()}
          empty="No validators indexed yet."
        />
      </Section>
    </>
  );
}

function UptimeMap({ blocks }: { blocks: Array<{ height: number; signed: boolean }> }) {
  const missed = blocks.filter((b) => !b.signed).length;
  return (
    <div>
      <p className="pb-2 text-14 text-bone-dim">
        Signed {blocks.length - missed} of the last {blocks.length} blocks
        {missed > 0 ? `, missed ${missed}` : ''}.
      </p>
      <ol
        className="grid grid-cols-[repeat(20,minmax(0,1fr))] gap-[3px]"
        aria-label="Signed and missed blocks"
      >
        {[...blocks].reverse().map((b) => (
          <li key={b.height}>
            <Tooltip content={`Block ${b.height}: ${b.signed ? 'signed' : 'missed'}`}>
              <a
                href={`/block/${b.height}`}
                aria-label={`Block ${b.height} ${b.signed ? 'signed' : 'missed'}`}
                data-signed={b.signed}
                className={`block aspect-square ${b.signed ? 'bg-olive' : 'bg-down'}`}
              />
            </Tooltip>
          </li>
        ))}
      </ol>
    </div>
  );
}

export function ValidatorPage({ operator }: { operator: string }) {
  const valid = isValoper(operator);
  const list = useValidatorList();
  const { status } = useNetworkStatus();
  const chain = useValidatorChain(valid ? operator : '', status?.height ?? null);
  if (!valid)
    return (
      <NotFound
        what="validator address"
        hint={`Validator addresses start with ${BECH32.valAddr}1.`}
      />
    );
  const info = list.data?.find((v) => v.operator === operator) ?? null;
  const sv = chain.validator.data;
  if (chain.validator.isLoading || list.isLoading) return <Loading lines={6} />;
  if (chain.validator.error)
    return (
      <LoadError error={chain.validator.error} onRetry={() => void chain.validator.refetch()} />
    );
  if (!sv && !info) return <NotFound what="validator with this address" />;
  const account = toBech32(addressBytes(operator), BECH32.accAddr);
  const website = safeHttpUrl(sv?.description.website ?? info?.website ?? null);
  const signing = chain.signing.data;
  return (
    <>
      <PageHead
        mark="Validator"
        title={cleanText(sv?.description.moniker ?? info?.moniker ?? '', 60) || 'Unnamed validator'}
        actions={
          info ? (
            <StatusBadge v={info} />
          ) : sv?.jailed ? (
            <Badge tone="down">JAILED</Badge>
          ) : undefined
        }
      />
      <Section title="Details">
        <KV
          items={[
            { label: 'Operator', value: <MonoValue className="break-all">{operator}</MonoValue> },
            { label: 'Account', value: <Addr address={account} /> },
            info
              ? {
                  label: 'Voting power',
                  value: <Amount value={info.votingPower} decimals={DENOM.exponent} coin />,
                }
              : null,
            info
              ? {
                  label: 'Commission',
                  value: <MonoValue>{formatBps(info.commissionBps, 2)}</MonoValue>,
                }
              : null,
            sv
              ? {
                  label: 'Max commission',
                  value: (
                    <MonoValue>
                      {formatPct(mulDec(sv.commission.commission_rates.max_rate, '100'), 2)}
                    </MonoValue>
                  ),
                }
              : null,
            info
              ? {
                  label: 'Uptime (indexer)',
                  value: <MonoValue>{formatPct(info.uptimePct, 2)}</MonoValue>,
                }
              : null,
            signing?.info
              ? {
                  label: 'Missed in window',
                  value: (
                    <MonoValue>{`${signing.info.missed_blocks_counter} of ${signing.window}`}</MonoValue>
                  ),
                }
              : null,
            signing?.info?.tombstoned
              ? { label: 'Tombstoned', value: <Badge tone="down">YES</Badge> }
              : null,
            chain.ids.data
              ? {
                  label: 'Consensus address',
                  value: <MonoValue className="break-all">{chain.ids.data.bech32}</MonoValue>,
                }
              : null,
            website
              ? {
                  label: 'Website',
                  value: (
                    <a
                      href={website}
                      target="_blank"
                      rel="noopener noreferrer nofollow"
                      className="text-chem break-all"
                    >
                      {cleanText(website, 80)}
                    </a>
                  ),
                }
              : null,
            sv?.description.details
              ? {
                  label: 'Details',
                  value: (
                    <span className="whitespace-pre-line">
                      {cleanMultiline(sv.description.details, 400)}
                    </span>
                  ),
                }
              : null,
          ]}
        />
      </Section>
      <Section title={`Last ${UPTIME_BLOCKS} blocks`}>
        {chain.uptime.isLoading || !chain.uptime.data ? (
          chain.uptime.error ? (
            <LoadError error={chain.uptime.error} onRetry={() => void chain.uptime.refetch()} />
          ) : (
            <Loading lines={3} />
          )
        ) : (
          <UptimeMap blocks={chain.uptime.data} />
        )}
      </Section>
    </>
  );
}

// ---------------------------------------------------------------- governance

function proposalTitle(p: Proposal): string {
  return cleanText(p.title || '', 120) || `Proposal #${p.id}`;
}

const STATUS_TONE: Record<string, 'chem' | 'olive' | 'down' | 'wait'> = {
  Voting: 'chem',
  Passed: 'olive',
  Rejected: 'down',
  Failed: 'down',
  Deposit: 'wait',
};

function ProposalStatus({ p }: { p: Proposal }) {
  const label = proposalStatusLabel(p.status);
  return <Badge tone={STATUS_TONE[label] ?? 'wait'}>{label.toUpperCase()}</Badge>;
}

const PROPOSAL_COLUMNS: Array<Column<Proposal>> = [
  {
    id: 'id',
    header: '#',
    width: '64px',
    cell: (p) => <InLink to={`/proposal/${p.id}`}>{p.id}</InLink>,
  },
  {
    id: 'title',
    header: 'Title',
    width: 'minmax(240px, 3fr)',
    cell: (p) => <InLink to={`/proposal/${p.id}`}>{proposalTitle(p)}</InLink>,
  },
  { id: 'status', header: 'Status', width: '110px', cell: (p) => <ProposalStatus p={p} /> },
  {
    id: 'end',
    header: 'Voting ends',
    width: '180px',
    hideOnMobile: true,
    cell: (p) =>
      p.voting_end_time ? (
        <MonoValue>{formatAbsoluteTime(Date.parse(p.voting_end_time))}</MonoValue>
      ) : (
        '—'
      ),
  },
];

function proposalCard(p: Proposal) {
  return (
    <>
      <div className="flex items-center justify-between gap-2 pb-1">
        <InLink to={`/proposal/${p.id}`}>#{p.id}</InLink>
        <ProposalStatus p={p} />
      </div>
      <p className="text-bone">{proposalTitle(p)}</p>
    </>
  );
}

export function ProposalsPage() {
  const q = useProposals();
  return (
    <>
      <PageHead mark="Governance" title="Proposals" />
      <Section flush>
        <Rows
          label="Proposals"
          rows={q.data}
          rowKey={(p) => p.id}
          columns={PROPOSAL_COLUMNS}
          card={proposalCard}
          loading={q.isLoading}
          error={q.error}
          onRetry={() => void q.refetch()}
          empty="No proposals yet."
        />
      </Section>
    </>
  );
}

function TallyView({ tally }: { tally: Tally }) {
  const rows: Array<[string, string]> = [
    ['Yes', tally.yes_count],
    ['No', tally.no_count],
    ['No with veto', tally.no_with_veto_count],
    ['Abstain', tally.abstain_count],
  ];
  const total = rows.reduce((a, [, v]) => a + BigInt(v || '0'), 0n);
  return (
    <KV
      items={rows.map(([label, v]) => ({
        label,
        value: (
          <span className="inline-flex items-center gap-2">
            <Amount value={v || '0'} decimals={DENOM.exponent} coin />
            <MonoValue tone="faint">
              {total > 0n ? formatBps(Number((BigInt(v || '0') * 10_000n) / total), 2) : '0%'}
            </MonoValue>
          </span>
        ),
      }))}
    />
  );
}

export function ProposalPage({ id }: { id: string }) {
  const valid = /^\d{1,18}$/.test(id);
  const { proposal, tally } = useProposal(valid ? id : '');
  if (!valid) return <NotFound what="proposal" />;
  if (proposal.isLoading) return <Loading lines={6} />;
  if (proposal.error)
    return <LoadError error={proposal.error} onRetry={() => void proposal.refetch()} />;
  const p = proposal.data;
  if (!p) return <NotFound what={`proposal #${id}`} />;
  const msgs = p.messages.map((m) => decodeMsgJson(splitAny(m)));
  const t = tally.data ?? p.final_tally_result ?? null;
  return (
    <>
      <PageHead
        mark={`PROPOSAL #${p.id}`}
        title={proposalTitle(p)}
        actions={<ProposalStatus p={p} />}
      />
      <Section title="Overview">
        <KV
          items={[
            p.proposer ? { label: 'Proposer', value: <Addr address={p.proposer} /> } : null,
            p.submit_time
              ? {
                  label: 'Submitted',
                  value: <MonoValue>{formatAbsoluteTime(Date.parse(p.submit_time))}</MonoValue>,
                }
              : null,
            p.voting_start_time
              ? {
                  label: 'Voting starts',
                  value: (
                    <MonoValue>{formatAbsoluteTime(Date.parse(p.voting_start_time))}</MonoValue>
                  ),
                }
              : null,
            p.voting_end_time
              ? {
                  label: 'Voting ends',
                  value: <MonoValue>{formatAbsoluteTime(Date.parse(p.voting_end_time))}</MonoValue>,
                }
              : null,
            p.total_deposit?.length
              ? {
                  label: 'Deposit',
                  value: (
                    <span className="flex flex-col">
                      {p.total_deposit.map((c) =>
                        c.denom === DENOM.base ? (
                          <Amount key={c.denom} value={c.amount} decimals={DENOM.exponent} coin />
                        ) : (
                          <MonoValue
                            key={c.denom}
                          >{`${c.amount} ${cleanText(c.denom, 40)}`}</MonoValue>
                        ),
                      )}
                    </span>
                  ),
                }
              : null,
            p.expedited ? { label: 'Expedited', value: 'Yes' } : null,
            p.failed_reason ? { label: 'Failed', value: cleanText(p.failed_reason, 300) } : null,
            p.summary
              ? {
                  label: 'Summary',
                  value: (
                    <span className="whitespace-pre-line">{cleanMultiline(p.summary, 2000)}</span>
                  ),
                }
              : null,
          ]}
        />
      </Section>
      {t && (
        <Section
          title={p.status === 'PROPOSAL_STATUS_VOTING_PERIOD' ? 'Tally (live)' : 'Final tally'}
        >
          <TallyView tally={t} />
        </Section>
      )}
      <Section title={`Messages (${msgs.length})`}>
        {msgs.length ? (
          <DecodedMessages msgs={msgs} />
        ) : (
          <p className="text-14 text-bone-dim">A text proposal: no messages.</p>
        )}
      </Section>
    </>
  );
}
