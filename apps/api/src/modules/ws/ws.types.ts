import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import type { WebSocket } from 'ws';
import type { PublicChatMessage } from '../chat/chat.types.js';
import type {
  InningsSummarySource,
  InningsSummaryUpdateEvent,
} from '../innings-summary/innings-summary.types.js';
import type {
  PredictionSettlementNotification,
  PredictionUpdateReason,
} from '../predictions/predictions.settlement.js';
import type { PublicBall } from '../simulator/simulator.types.js';

export interface WsBallFrame extends PublicBall {
  readonly type: 'ball';
}

export interface WsPredictionsUpdatedFrame {
  readonly type: 'predictions_updated';
  readonly matchId: string;
  readonly asOfSeq: number;
  readonly cycleNumber: number;
  readonly innings: 1 | 2;
  readonly over: number;
  readonly reason: PredictionUpdateReason;
  readonly leaderboardChanged: boolean;
}

export interface WsChatMessageFrame {
  readonly type: 'chat_message';
  readonly replay?: boolean;
  readonly matchId: string;
  readonly chatSeq: number;
  readonly message: PublicChatMessage;
}

export interface WsChatResetFrame {
  readonly type: 'chat_reset';
  readonly matchId: string;
  readonly reason: 'CURSOR_AHEAD';
  readonly latestChatSeq: number;
}

export interface WsCommentaryUpdatedFrame {
  readonly type: 'commentary_updated';
  readonly matchId: string;
  readonly cycleNumber: number;
  readonly commentarySeq: number;
  readonly ballSeq: number;
  readonly commentary: string;
  readonly commentaryStatus: 'ready' | 'failed';
  readonly source: 'ai' | 'fallback';
}

export interface WsCommentaryResetFrame {
  readonly type: 'commentary_reset';
  readonly matchId: string;
  readonly reason: 'CURSOR_AHEAD';
  readonly latestCommentarySeq: number;
}

export interface WsInningsSummaryUpdatedFrame {
  readonly type: 'innings_summary_updated';
  readonly matchId: string;
  readonly cycleNumber: number;
  readonly innings: 1 | 2;
  readonly endSeq: number;
  readonly status: 'ready' | 'fallback';
  readonly source: InningsSummarySource;
  readonly revision: number;
}

export interface WsErrorFrame {
  readonly type: 'error';
  readonly code: string;
  readonly message: string;
  readonly latestSeq?: number;
}

export interface WsHubOptions {
  readonly replayBatchSize?: number;
  readonly chatReplayBatchSize?: number;
  readonly commentaryReplayBatchSize?: number;
  readonly maxBufferedBytes?: number;
  readonly backpressureTimeoutMs?: number;
  readonly heartbeatIntervalMs?: number;
  readonly reconcileIntervalMs?: number;
  /** Optional test hook invoked between replay batches. */
  readonly onReplayBatchSent?: (matchId: string, batchIndex: number) => void | Promise<void>;
  /** Optional test hook invoked between chat replay batches. */
  readonly onChatReplayBatchSent?: (matchId: string, batchIndex: number) => void | Promise<void>;
  /** Optional test hook invoked between commentary replay batches. */
  readonly onCommentaryReplayBatchSent?: (matchId: string, batchIndex: number) => void | Promise<void>;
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
  readonly notifyMatch: (
    matchId: string,
    predictionUpdate?: PredictionSettlementNotification | null,
  ) => void;
  readonly notifyChatMatch: (matchId: string) => void;
  readonly notifyCommentaryMatch: (matchId: string) => void;
  readonly notifySummaryUpdate?: (event: InningsSummaryUpdateEvent) => void;
  readonly stop: () => Promise<void>;
  readonly getStats: () => WsHubStats;
}
