import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import type { WebSocket } from 'ws';
import type { PublicBall } from '../simulator/simulator.types.js';

export interface WsBallFrame extends PublicBall {
  readonly type: 'ball';
}

export interface WsErrorFrame {
  readonly type: 'error';
  readonly code: string;
  readonly message: string;
  readonly latestSeq?: number;
}

export interface WsHubOptions {
  readonly replayBatchSize?: number;
  readonly maxBufferedBytes?: number;
  readonly backpressureTimeoutMs?: number;
  readonly heartbeatIntervalMs?: number;
  readonly reconcileIntervalMs?: number;
  /** Optional test hook invoked between replay batches. */
  readonly onReplayBatchSent?: (matchId: string, batchIndex: number) => void | Promise<void>;
  /** Optional override for reading socket bufferedAmount in tests. */
  readonly getBufferedAmount?: (ws: WebSocket) => number;
}

export interface WsHubStats {
  readonly activeMatches: number;
  readonly totalConnections: number;
}

export interface WsHub {
  readonly handleUpgrade: (
    req: IncomingMessage,
    socket: Duplex,
    head: Buffer,
  ) => void;
  readonly notifyMatch: (matchId: string) => void;
  readonly stop: () => Promise<void>;
  readonly getStats: () => WsHubStats;
}
