import type { MatchStatus } from '@krikbuzz/shared';
import type { ConnectionStatus } from '../types/liveMatch';

export type AskFreshnessKind =
  | 'current'
  | 'newer_deliveries'
  | 'catching_up'
  | 'previous_cycle'
  | 'offline'
  | 'completed'
  | 'unknown';

export interface AskFreshnessInfo {
  readonly kind: AskFreshnessKind;
  readonly label: string;
  readonly canRefresh: boolean;
  readonly newerCount: number;
}

export function computeAskFreshness(params: {
  readonly responseCycleNumber: number | null;
  readonly responseAsOfSeq: number;
  readonly activeCycleNumber: number | null;
  readonly visibleSeq: number;
  readonly connectionStatus: ConnectionStatus;
  readonly matchStatus?: MatchStatus;
}): AskFreshnessInfo {
  const {
    responseCycleNumber,
    responseAsOfSeq,
    activeCycleNumber,
    visibleSeq,
    connectionStatus,
    matchStatus,
  } = params;

  if (
    responseCycleNumber === null || activeCycleNumber === null ||
    !Number.isSafeInteger(visibleSeq) || visibleSeq < 0 ||
    !Number.isSafeInteger(responseAsOfSeq) ||
    responseAsOfSeq < 0
  ) {
    return { kind: 'unknown', label: 'Snapshot recorded', canRefresh: false, newerCount: 0 };
  }

  if (responseCycleNumber < activeCycleNumber) {
    return {
      kind: 'previous_cycle',
      label: `Previous match (#${responseCycleNumber})`,
      canRefresh: false,
      newerCount: 0,
    };
  }

  if (connectionStatus === 'offline' || connectionStatus === 'unavailable') {
    return {
      kind: 'offline',
      label: 'Live updates paused',
      canRefresh: false,
      newerCount: 0,
    };
  }

  if (connectionStatus !== 'live' || responseCycleNumber > activeCycleNumber || responseAsOfSeq > visibleSeq) {
    return {
      kind: 'catching_up',
      label: 'Match feed catching up',
      canRefresh: false,
      newerCount: 0,
    };
  }

  const diff = visibleSeq - responseAsOfSeq;
  if (diff > 0) {
    return {
      kind: 'newer_deliveries',
      label: `${diff} ${diff === 1 ? 'delivery' : 'deliveries'} since this answer`,
      canRefresh: true,
      newerCount: diff,
    };
  }

  if (matchStatus === 'completed') {
    return {
      kind: 'completed',
      label: 'Final match data',
      canRefresh: false,
      newerCount: 0,
    };
  }

  return {
    kind: 'current',
    label: 'Up to date',
    canRefresh: false,
    newerCount: 0,
  };
}
