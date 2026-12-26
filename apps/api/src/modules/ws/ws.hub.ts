import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Duplex } from 'node:stream';
import type { Pool } from 'pg';
import type { Logger } from 'pino';
import { WebSocket, WebSocketServer } from 'ws';
import type { ApiErrorBody } from '@krikbuzz/shared';
import { AppError } from '../../utils/errors.js';
import { getChatHighWaterSeq, readChatMessagesInRange } from '../chat/chat.repository.js';
import type { ChatService } from '../chat/chat.service.js';
import {
  getCommentaryHighWaterSeq,
  readCommentaryUpdatesInRange,
} from '../commentary/commentary.repository.js';
import type { CommentaryWorker } from '../commentary/commentary.worker.js';
import type { InningsSummaryUpdateEvent } from '../innings-summary/innings-summary.types.js';
import type { InningsSummaryWorker } from '../innings-summary/innings-summary.worker.js';
import { fetchBallBatch, getMatchHighWaterSeq } from '../matches/matches.queries.js';
import type { PredictionSettlementNotification } from '../predictions/predictions.settlement.js';
import type { SimulatorService } from '../simulator/simulator.service.js';
import type {
  WsBallFrame,
  WsChatMessageFrame,
  WsChatResetFrame,
  WsCommentaryResetFrame,
  WsCommentaryUpdatedFrame,
  WsErrorFrame,
  WsHub,
  WsHubOptions,
  WsHubStats,
  WsInningsSummaryUpdatedFrame,
  WsPredictionsUpdatedFrame,
} from './ws.types.js';
import { parseWsUpgradeRequest } from './ws.validation.js';

const DEFAULT_REPLAY_BATCH_SIZE = 500;
const DEFAULT_CHAT_REPLAY_BATCH_SIZE = 50;
const DEFAULT_COMMENTARY_REPLAY_BATCH_SIZE = 50;
const DEFAULT_MAX_BUFFERED_BYTES = 1_048_576; // 1 MiB per socket
const DEFAULT_BACKPRESSURE_TIMEOUT_MS = 2_000;
const DEFAULT_HEARTBEAT_INTERVAL_MS = 30_000;
const DEFAULT_RECONCILE_INTERVAL_MS = 5_000;
const MAX_CLIENT_MESSAGE_BYTES = 1_024;
const SHUTDOWN_GRACE_MS = 1_000;

interface ChatConnectionState {
  cursor: number;
  phase: 'replaying' | 'live';
  replayPendingNotify: boolean;
}

interface CommentaryConnectionState {
  cursor: number;
  phase: 'replaying' | 'live';
  replayPendingNotify: boolean;
}

interface WsConnection {
  readonly id: number;
  readonly matchId: string;
  readonly socket: WebSocket;
  readonly subscribePredictions: boolean;
  readonly subscribeSummaries: boolean;
  cursor: number;
  state: 'replaying' | 'live' | 'closed';
  replayPendingNotify: boolean;
  pendingPredictionUpdate: WsPredictionsUpdatedFrame | null;
  pendingSummaryUpdates: WsInningsSummaryUpdatedFrame[];
  chat: ChatConnectionState | null;
  commentary: CommentaryConnectionState | null;
  isAlive: boolean;
}

function toPredictionsUpdatedFrame(
  notification: PredictionSettlementNotification,
): WsPredictionsUpdatedFrame {
  return {
    type: 'predictions_updated',
    matchId: notification.matchId,
    asOfSeq: notification.asOfSeq,
    cycleNumber: notification.cycleNumber,
    innings: notification.innings,
    over: notification.over,
    reason: notification.reason,
    leaderboardChanged: notification.leaderboardChanged,
  };
}

function coalescePredictionUpdate(
  existing: WsPredictionsUpdatedFrame | null,
  next: WsPredictionsUpdatedFrame,
): WsPredictionsUpdatedFrame {
  if (!existing) return next;
  const leaderboardChanged = existing.leaderboardChanged || next.leaderboardChanged;
  return next.asOfSeq >= existing.asOfSeq
    ? { ...next, leaderboardChanged }
    : { ...existing, leaderboardChanged };
}

interface MatchDispatcherState {
  readonly connections: Set<WsConnection>;
  dispatching: boolean;
  pendingWakeup: boolean;
  chatDispatching: boolean;
  chatPendingWakeup: boolean;
  commentaryDispatching: boolean;
  commentaryPendingWakeup: boolean;
}

function writeHttpRejection(
  socket: Duplex,
  statusCode: number,
  statusText: string,
  code: string,
  message: string,
): void {
  if (socket.destroyed) return;
  const body: ApiErrorBody = { error: { code, message } };
  const json = JSON.stringify(body);
  const response =
    `HTTP/1.1 ${statusCode} ${statusText}\r\n` +
    'Content-Type: application/json; charset=utf-8\r\n' +
    `Content-Length: ${Buffer.byteLength(json)}\r\n` +
    'Connection: close\r\n\r\n' +
    json;
  socket.write(response, () => {
    socket.destroy();
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref();
  });
}

export function createWsHub(deps: {
  readonly pool: Pool;
  readonly logger: Logger;
  readonly server?: HttpServer;
  readonly simulatorService?: SimulatorService;
  readonly chatService?: ChatService;
  readonly commentaryWorker?: CommentaryWorker;
  readonly inningsSummaryWorker?: InningsSummaryWorker;
  readonly options?: WsHubOptions;
}): WsHub {
  const replayBatchSize = deps.options?.replayBatchSize ?? DEFAULT_REPLAY_BATCH_SIZE;
  const chatReplayBatchSize =
    deps.options?.chatReplayBatchSize ?? DEFAULT_CHAT_REPLAY_BATCH_SIZE;
  const commentaryReplayBatchSize =
    deps.options?.commentaryReplayBatchSize ?? DEFAULT_COMMENTARY_REPLAY_BATCH_SIZE;
  const maxBufferedBytes = deps.options?.maxBufferedBytes ?? DEFAULT_MAX_BUFFERED_BYTES;
  const backpressureTimeoutMs =
    deps.options?.backpressureTimeoutMs ?? DEFAULT_BACKPRESSURE_TIMEOUT_MS;
  const heartbeatIntervalMs =
    deps.options?.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS;
  const reconcileIntervalMs =
    deps.options?.reconcileIntervalMs ?? DEFAULT_RECONCILE_INTERVAL_MS;
  const readBufferedAmount =
    deps.options?.getBufferedAmount ?? ((ws: WebSocket) => ws.bufferedAmount);

  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_CLIENT_MESSAGE_BYTES });
  const matchDispatchers = new Map<string, MatchDispatcherState>();
  let nextConnId = 1;
  let stopped = false;

  const getOrCreateDispatcher = (matchId: string): MatchDispatcherState => {
    let entry = matchDispatchers.get(matchId);
    if (!entry) {
      entry = {
        connections: new Set<WsConnection>(),
        dispatching: false,
        pendingWakeup: false,
        chatDispatching: false,
        chatPendingWakeup: false,
        commentaryDispatching: false,
        commentaryPendingWakeup: false,
      };
      matchDispatchers.set(matchId, entry);
    }
    return entry;
  };

  const cleanupConnection = (conn: WsConnection): void => {
    if (conn.state === 'closed') return;
    conn.state = 'closed';
    if (conn.chat) {
      conn.chat.phase = 'live';
      conn.chat.replayPendingNotify = false;
    }
    if (conn.commentary) {
      conn.commentary.phase = 'live';
      conn.commentary.replayPendingNotify = false;
    }
    const dispatcher = matchDispatchers.get(conn.matchId);
    if (dispatcher) {
      dispatcher.connections.delete(conn);
      if (
        dispatcher.connections.size === 0 &&
        !dispatcher.dispatching &&
        !dispatcher.chatDispatching &&
        !dispatcher.commentaryDispatching
      ) {
        matchDispatchers.delete(conn.matchId);
      }
    }
  };

  const closeSlowClient = (conn: WsConnection): void => {
    deps.logger.warn(
      { connId: conn.id, matchId: conn.matchId, cursor: conn.cursor, bufferedAmount: conn.socket.bufferedAmount },
      'Closing slow WebSocket client exceeding buffer limit',
    );
    cleanupConnection(conn);
    if (conn.socket.readyState === WebSocket.OPEN || conn.socket.readyState === WebSocket.CONNECTING) {
      conn.socket.close(4008, 'Slow consumer exceeded outbound buffer limit');
    }
  };

  const failSend = (conn: WsConnection): void => {
    if (conn.state === 'closed') return;
    deps.logger.warn({ connId: conn.id, matchId: conn.matchId }, 'WebSocket send failed');
    cleanupConnection(conn);
    conn.socket.terminate();
  };

  const trySendImmediate = (conn: WsConnection, payload: string): boolean => {
    if (stopped || conn.state === 'closed' || conn.socket.readyState !== WebSocket.OPEN) {
      return false;
    }
    const currentBuffered = readBufferedAmount(conn.socket);
    const payloadBytes = Buffer.byteLength(payload, 'utf8');
    if (
      currentBuffered > maxBufferedBytes ||
      (currentBuffered > 0 && currentBuffered + payloadBytes > maxBufferedBytes)
    ) {
      closeSlowClient(conn);
      return false;
    }
    try {
      conn.socket.send(payload, (error) => {
        if (error) failSend(conn);
      });
      return true;
    } catch {
      failSend(conn);
      return false;
    }
  };

  // Leave room for live balls during historical chat replay. Permit a single
  // frame on a drained socket even when a test buffer is smaller than the frame.
  const chatReplayBudget = Math.floor(maxBufferedBytes * 0.75);
  const waitForBufferSpace = async (
    conn: WsConnection, payloadBytes: number, budget = maxBufferedBytes,
  ): Promise<boolean> => {
    const deadline = Date.now() + backpressureTimeoutMs;
    while (
      !stopped &&
      conn.state !== 'closed' &&
      conn.socket.readyState === WebSocket.OPEN &&
      readBufferedAmount(conn.socket) > Math.max(0, budget - payloadBytes)
    ) {
      if (Date.now() >= deadline) {
        closeSlowClient(conn);
        return false;
      }
      await sleep(25);
    }
    return !stopped && conn.state !== 'closed' && conn.socket.readyState === WebSocket.OPEN;
  };

  const flushPendingPredictionUpdate = (conn: WsConnection): void => {
    if (
      !conn.subscribePredictions ||
      conn.state !== 'live' ||
      conn.pendingPredictionUpdate === null
    ) {
      return;
    }
    if (conn.cursor < conn.pendingPredictionUpdate.asOfSeq) {
      return;
    }
    const frame = conn.pendingPredictionUpdate;
    conn.pendingPredictionUpdate = null;
    trySendImmediate(conn, JSON.stringify(frame));
  };

  const flushPendingSummaryUpdates = (conn: WsConnection): void => {
    if (
      !conn.subscribeSummaries ||
      conn.state !== 'live' ||
      conn.pendingSummaryUpdates.length === 0
    ) {
      return;
    }
    const remaining: WsInningsSummaryUpdatedFrame[] = [];
    for (const frame of conn.pendingSummaryUpdates) {
      if (conn.cursor >= frame.endSeq) {
        trySendImmediate(conn, JSON.stringify(frame));
      } else {
        remaining.push(frame);
      }
    }
    conn.pendingSummaryUpdates = remaining;
  };

  const pumpReplay = async (conn: WsConnection, initialHighWater: number): Promise<void> => {
    let targetHighWater = initialHighWater;

    try {
      let batchIndex = 0;
      while (!stopped && conn.state === 'replaying') {
        if (conn.cursor < targetHighWater) {
          const batch = await fetchBallBatch(deps.pool, {
            matchId: conn.matchId,
            afterSeq: conn.cursor,
            highWaterSeq: targetHighWater,
            limit: replayBatchSize,
          });

          if (stopped || conn.state !== 'replaying') return;

          if (batch.length === 0) {
            // Reached end of available rows up to targetHighWater.
            conn.cursor = Math.max(conn.cursor, targetHighWater);
          } else {
            for (const ball of batch) {
              if (stopped || conn.state !== 'replaying') return;
              if (ball.seq <= conn.cursor) continue;

              const frame: WsBallFrame = { type: 'ball', ...ball };
              const payload = JSON.stringify(frame);
              const bytes = Buffer.byteLength(payload);
              if (readBufferedAmount(conn.socket) + bytes > maxBufferedBytes) {
                if (!(await waitForBufferSpace(conn, bytes))) return;
              }
              if (!trySendImmediate(conn, payload)) return;
              conn.cursor = ball.seq;
            }

            batchIndex += 1;
            if (deps.options?.onReplayBatchSent) {
              await deps.options.onReplayBatchSent(conn.matchId, batchIndex);
            }
          }

          if (conn.cursor < targetHighWater && batch.length === replayBatchSize) {
            continue;
          }
        }

        // Catch-up pass reached targetHighWater. Check for any deliveries committed
        // during the replay before atomically flipping this socket to 'live'.
        if (stopped || conn.state !== 'replaying') return;
        conn.replayPendingNotify = false;
        const latestNow = await getMatchHighWaterSeq(deps.pool, conn.matchId);
        if (stopped || conn.state !== 'replaying') return;

        if (latestNow !== null && latestNow > conn.cursor) {
          targetHighWater = latestNow;
          continue;
        }

        if (conn.replayPendingNotify) {
          continue;
        }

        conn.state = 'live';
        flushPendingPredictionUpdate(conn);
        flushPendingSummaryUpdates(conn);
        if (conn.commentary?.phase === 'live') {
          notifyCommentaryMatch(conn.matchId);
        }
        return;
      }
    } catch (error) {
      deps.logger.error(
        { err: error, connId: conn.id, matchId: conn.matchId, cursor: conn.cursor },
        'WebSocket replay failed',
      );
      cleanupConnection(conn);
      if (conn.socket.readyState === WebSocket.OPEN) {
        conn.socket.close(1011, 'Replay error');
      }
    }
  };

  // Only advance contiguous cursors. The database dispatcher fills any gaps.
  const broadcastBall = (frame: WsBallFrame, connections: Iterable<WsConnection>): boolean => {
    const payload = JSON.stringify(frame);
    let needsCatchUp = false;
    let wakeCommentary = false;
    for (const conn of connections) {
      if (conn.state === 'replaying') {
        conn.replayPendingNotify = true;
        continue;
      }
      if (conn.state !== 'live' || frame.seq <= conn.cursor) continue;
      if (frame.seq !== conn.cursor + 1) {
        needsCatchUp = true;
        continue;
      }
      if (!trySendImmediate(conn, payload)) continue;
      conn.cursor = frame.seq;
      flushPendingPredictionUpdate(conn);
      flushPendingSummaryUpdates(conn);
      if (conn.commentary?.phase === 'live') wakeCommentary = true;
    }
    if (wakeCommentary) notifyCommentaryMatch(frame.matchId);
    return needsCatchUp;
  };

  const runMatchDispatch = async (matchId: string): Promise<void> => {
    const dispatcher = matchDispatchers.get(matchId);
    if (!dispatcher || dispatcher.dispatching || stopped) return;

    dispatcher.dispatching = true;
    try {
      while (!stopped && dispatcher.connections.size > 0) {
        dispatcher.pendingWakeup = false;

        const highWaterSeq = await getMatchHighWaterSeq(deps.pool, matchId);
        if (stopped || highWaterSeq === null) break;

        let minLiveCursor = Number.POSITIVE_INFINITY;
        const liveConns: WsConnection[] = [];

        for (const conn of dispatcher.connections) {
          if (conn.state === 'replaying') {
            conn.replayPendingNotify = true;
          } else if (conn.state === 'live' && conn.cursor < highWaterSeq) {
            liveConns.push(conn);
            if (conn.cursor < minLiveCursor) {
              minLiveCursor = conn.cursor;
            }
          }
        }

        if (liveConns.length > 0 && Number.isFinite(minLiveCursor)) {
          let cursor = minLiveCursor;
          while (!stopped && cursor < highWaterSeq) {
            const batch = await fetchBallBatch(deps.pool, {
              matchId,
              afterSeq: cursor,
              highWaterSeq,
              limit: replayBatchSize,
            });

            if (stopped || batch.length === 0) break;

            for (const ball of batch) {
              broadcastBall({ type: 'ball', ...ball }, liveConns);
              cursor = ball.seq;
            }

            if (batch.length < replayBatchSize) break;
          }
        }

        // Flush any pending prediction updates for live sockets already at/past asOfSeq.
        for (const conn of dispatcher.connections) {
          flushPendingPredictionUpdate(conn);
          flushPendingSummaryUpdates(conn);
        }

        if (!dispatcher.pendingWakeup) {
          break;
        }
      }
    } catch (error) {
      deps.logger.error({ err: error, matchId }, 'WebSocket match dispatch failed');
    } finally {
      dispatcher.dispatching = false;
      if (
        dispatcher.connections.size === 0 &&
        !dispatcher.chatDispatching &&
        !dispatcher.commentaryDispatching
      ) {
        matchDispatchers.delete(matchId);
      } else if (dispatcher.connections.size > 0 && dispatcher.pendingWakeup && !stopped) {
        void runMatchDispatch(matchId);
      }
    }
  };

  const pumpChatReplay = async (conn: WsConnection, initialChatHighWater: number): Promise<void> => {
    const chatState = conn.chat;
    if (!chatState) return;

    let targetHighWater = initialChatHighWater;
    const isConnOpen = () => !stopped && conn.state !== 'closed';

    try {
      let batchIndex = 0;
      while (isConnOpen() && chatState.phase === 'replaying') {
        if (chatState.cursor < targetHighWater) {
          const batch = await readChatMessagesInRange(deps.pool, {
            matchId: conn.matchId,
            afterSeq: chatState.cursor,
            throughSeq: targetHighWater,
            limit: chatReplayBatchSize,
          });

          if (!isConnOpen() || chatState.phase !== 'replaying') return;

          for (const msg of batch) {
            if (!isConnOpen() || chatState.phase !== 'replaying') return;
            if (msg.chatSeq <= chatState.cursor) continue;

            const frame: WsChatMessageFrame = {
              type: 'chat_message',
              replay: msg.chatSeq <= initialChatHighWater,
              matchId: msg.matchId,
              chatSeq: msg.chatSeq,
              message: msg,
            };
            const payload = JSON.stringify(frame);
            const payloadBytes = Buffer.byteLength(payload, 'utf8');

            if (readBufferedAmount(conn.socket) + payloadBytes > chatReplayBudget) {
              const drained = await waitForBufferSpace(conn, payloadBytes, chatReplayBudget);
              if (!drained) return;
            }

            if (!trySendImmediate(conn, payload)) {
              return;
            }
            chatState.cursor = msg.chatSeq;
          }

          if (batch.length < chatReplayBatchSize) {
            // Entire queried range [afterSeq+1..targetHighWater] has been scanned;
            // advance past any deleted-message sequence gaps.
            chatState.cursor = Math.max(chatState.cursor, targetHighWater);
          }

          batchIndex += 1;
          if (deps.options?.onChatReplayBatchSent) {
            await deps.options.onChatReplayBatchSent(conn.matchId, batchIndex);
          }

          if (chatState.cursor < targetHighWater && batch.length === chatReplayBatchSize) {
            // Yield between batches so live cricket deliveries are never starved.
            await sleep(0);
            continue;
          }
        }

        if (!isConnOpen()) return;
        chatState.replayPendingNotify = false;
        const latestNow = await getChatHighWaterSeq(deps.pool, conn.matchId);
        if (!isConnOpen() || chatState.phase !== 'replaying') return;

        if (latestNow !== null && latestNow > chatState.cursor) {
          targetHighWater = latestNow;
          continue;
        }

        if (chatState.replayPendingNotify) {
          continue;
        }

        chatState.phase = 'live';
        notifyChatMatch(conn.matchId);
        return;
      }
    } catch (error) {
      deps.logger.error(
        { err: error, connId: conn.id, matchId: conn.matchId, chatCursor: chatState.cursor },
        'WebSocket chat replay failed',
      );
      cleanupConnection(conn);
      if (conn.socket.readyState === WebSocket.OPEN) {
        conn.socket.close(1011, 'Chat replay error');
      }
    }
  };

  const runChatDispatch = async (matchId: string): Promise<void> => {
    const dispatcher = matchDispatchers.get(matchId);
    if (!dispatcher || dispatcher.chatDispatching || stopped) return;

    // Skip all chat DB work when no chat subscriber is attached to this match.
    let hasAnyChatSubscriber = false;
    for (const conn of dispatcher.connections) {
      if (conn.chat !== null) {
        hasAnyChatSubscriber = true;
        break;
      }
    }
    if (!hasAnyChatSubscriber) return;

    dispatcher.chatDispatching = true;
    try {
      while (!stopped && dispatcher.connections.size > 0) {
        dispatcher.chatPendingWakeup = false;

        const highWaterChatSeq = await getChatHighWaterSeq(deps.pool, matchId);
        if (stopped || highWaterChatSeq === null) break;

        let minLiveChatCursor = Number.POSITIVE_INFINITY;
        const liveChatConns: WsConnection[] = [];

        for (const conn of dispatcher.connections) {
          if (!conn.chat || conn.state === 'closed') continue;
          if (conn.chat.phase === 'replaying') {
            conn.chat.replayPendingNotify = true;
          } else if (conn.chat.phase === 'live' && conn.chat.cursor < highWaterChatSeq) {
            liveChatConns.push(conn);
            if (conn.chat.cursor < minLiveChatCursor) {
              minLiveChatCursor = conn.chat.cursor;
            }
          }
        }

        if (liveChatConns.length > 0 && Number.isFinite(minLiveChatCursor)) {
          let cursor = minLiveChatCursor;
          while (!stopped && cursor < highWaterChatSeq) {
            if (!liveChatConns.some((conn) => conn.state !== 'closed')) break;
            const batch = await readChatMessagesInRange(deps.pool, {
              matchId,
              afterSeq: cursor,
              throughSeq: highWaterChatSeq,
              limit: chatReplayBatchSize,
            });

            if (stopped) break;

            for (const msg of batch) {
              const frame: WsChatMessageFrame = {
                type: 'chat_message',
                matchId: msg.matchId,
                chatSeq: msg.chatSeq,
                message: msg,
              };
              const payload = JSON.stringify(frame);

              for (const conn of liveChatConns) {
                if (conn.state === 'closed' || !conn.chat || conn.chat.phase !== 'live') continue;
                if (msg.chatSeq <= conn.chat.cursor) continue;
                if (trySendImmediate(conn, payload)) {
                  conn.chat.cursor = msg.chatSeq;
                }
              }
              cursor = msg.chatSeq;
            }

            if (batch.length < chatReplayBatchSize) {
              // Advance past any deleted-message trailing gap up to highWaterChatSeq.
              for (const conn of liveChatConns) {
                if (conn.state !== 'closed' && conn.chat && conn.chat.phase === 'live') {
                  conn.chat.cursor = Math.max(conn.chat.cursor, highWaterChatSeq);
                }
              }
              break;
            }
          }
        }

        if (!dispatcher.chatPendingWakeup) {
          break;
        }
      }
    } catch (error) {
      deps.logger.error({ err: error, matchId }, 'WebSocket chat dispatch failed');
    } finally {
      dispatcher.chatDispatching = false;
      if (
        dispatcher.connections.size === 0 &&
        !dispatcher.dispatching &&
        !dispatcher.commentaryDispatching
      ) {
        matchDispatchers.delete(matchId);
      } else if (dispatcher.chatPendingWakeup && !stopped) {
        void runChatDispatch(matchId);
      }
    }
  };

  const pumpCommentaryReplay = async (
    conn: WsConnection,
    initialCommentaryHighWater: number,
  ): Promise<void> => {
    const commentaryState = conn.commentary;
    if (!commentaryState) return;

    let targetHighWater = initialCommentaryHighWater;
    const isConnOpen = () => !stopped && conn.state !== 'closed';

    try {
      let batchIndex = 0;
      while (isConnOpen() && commentaryState.phase === 'replaying') {
        if (commentaryState.cursor < targetHighWater) {
          const batch = await readCommentaryUpdatesInRange(
            deps.pool,
            conn.matchId,
            commentaryState.cursor,
            targetHighWater,
            commentaryReplayBatchSize,
          );

          if (!isConnOpen() || commentaryState.phase !== 'replaying') return;

          for (const update of batch) {
            if (!isConnOpen() || commentaryState.phase !== 'replaying') return;
            if (update.commentarySeq <= commentaryState.cursor) continue;
            // Ball and publication cursors advance independently. Do not hold
            // a connection to PostgreSQL or stall ball replay while waiting.
            if (update.ballSeq > conn.cursor) {
              notifyMatch(conn.matchId);
              while (isConnOpen() && update.ballSeq > conn.cursor) await sleep(10);
              if (!isConnOpen()) return;
            }

            const frame: WsCommentaryUpdatedFrame = {
              type: 'commentary_updated',
              matchId: update.matchId,
              cycleNumber: update.cycleNumber,
              commentarySeq: update.commentarySeq,
              ballSeq: update.ballSeq,
              commentary: update.commentary,
              commentaryStatus: update.commentaryStatus,
              source: update.source,
            };
            const payload = JSON.stringify(frame);
            const payloadBytes = Buffer.byteLength(payload, 'utf8');

            if (readBufferedAmount(conn.socket) + payloadBytes > chatReplayBudget) {
              const drained = await waitForBufferSpace(conn, payloadBytes, chatReplayBudget);
              if (!drained) return;
            }

            if (!trySendImmediate(conn, payload)) {
              return;
            }
            commentaryState.cursor = update.commentarySeq;
          }

          if (batch.length < commentaryReplayBatchSize) {
            commentaryState.cursor = Math.max(commentaryState.cursor, targetHighWater);
          }

          batchIndex += 1;
          if (deps.options?.onCommentaryReplayBatchSent) {
            await deps.options.onCommentaryReplayBatchSent(conn.matchId, batchIndex);
          }

          if (
            commentaryState.cursor < targetHighWater &&
            batch.length === commentaryReplayBatchSize
          ) {
            await sleep(0);
            continue;
          }
        }

        if (!isConnOpen()) return;
        commentaryState.replayPendingNotify = false;
        const latestNow = await getCommentaryHighWaterSeq(deps.pool, conn.matchId);
        if (!isConnOpen() || commentaryState.phase !== 'replaying') return;

        if (latestNow > commentaryState.cursor) {
          targetHighWater = latestNow;
          continue;
        }

        if (commentaryState.replayPendingNotify) {
          continue;
        }

        commentaryState.phase = 'live';
        notifyCommentaryMatch(conn.matchId);
        return;
      }
    } catch (error) {
      deps.logger.error(
        {
          err: error,
          connId: conn.id,
          matchId: conn.matchId,
          commentaryCursor: commentaryState.cursor,
        },
        'WebSocket commentary replay failed',
      );
      cleanupConnection(conn);
      if (conn.socket.readyState === WebSocket.OPEN) {
        conn.socket.close(1011, 'Commentary replay error');
      }
    }
  };

  const runCommentaryDispatch = async (matchId: string): Promise<void> => {
    const dispatcher = matchDispatchers.get(matchId);
    if (!dispatcher || dispatcher.commentaryDispatching || stopped) return;

    let hasAnyCommentarySubscriber = false;
    for (const conn of dispatcher.connections) {
      if (conn.commentary !== null) {
        hasAnyCommentarySubscriber = true;
        break;
      }
    }
    if (!hasAnyCommentarySubscriber) return;

    dispatcher.commentaryDispatching = true;
    try {
      while (!stopped && dispatcher.connections.size > 0) {
        dispatcher.commentaryPendingWakeup = false;

        const highWaterCommentarySeq = await getCommentaryHighWaterSeq(deps.pool, matchId);
        if (stopped) break;

        let minLiveCommentaryCursor = Number.POSITIVE_INFINITY;
        const liveCommentaryConns: WsConnection[] = [];

        for (const conn of dispatcher.connections) {
          if (!conn.commentary || conn.state === 'closed') continue;
          if (conn.commentary.phase === 'replaying') {
            conn.commentary.replayPendingNotify = true;
          } else if (
            conn.commentary.phase === 'live' &&
            conn.commentary.cursor < highWaterCommentarySeq
          ) {
            liveCommentaryConns.push(conn);
            if (conn.commentary.cursor < minLiveCommentaryCursor) {
              minLiveCommentaryCursor = conn.commentary.cursor;
            }
          }
        }

        if (liveCommentaryConns.length > 0 && Number.isFinite(minLiveCommentaryCursor)) {
          let cursor = minLiveCommentaryCursor;
          while (!stopped && cursor < highWaterCommentarySeq) {
            if (!liveCommentaryConns.some((conn) => conn.state !== 'closed')) break;
            const batch = await readCommentaryUpdatesInRange(
              deps.pool,
              matchId,
              cursor,
              highWaterCommentarySeq,
              commentaryReplayBatchSize,
            );

            if (stopped || batch.length === 0) break;

            for (const update of batch) {
              const frame: WsCommentaryUpdatedFrame = {
                type: 'commentary_updated',
                matchId: update.matchId,
                cycleNumber: update.cycleNumber,
                commentarySeq: update.commentarySeq,
                ballSeq: update.ballSeq,
                commentary: update.commentary,
                commentaryStatus: update.commentaryStatus,
                source: update.source,
              };
              const payload = JSON.stringify(frame);

              for (const conn of liveCommentaryConns) {
                if (
                  conn.state === 'closed' ||
                  !conn.commentary ||
                  conn.commentary.phase !== 'live'
                ) {
                  continue;
                }
                if (update.commentarySeq <= conn.commentary.cursor) continue;
                // Enforce delivery-before-commentary ordering on live sockets.
                // A blocked publication also blocks later publications for
                // this fan, even if those refer to earlier balls.
                if (update.commentarySeq !== conn.commentary.cursor + 1 || update.ballSeq > conn.cursor) continue;
                if (trySendImmediate(conn, payload)) {
                  conn.commentary.cursor = update.commentarySeq;
                }
              }
              cursor = update.commentarySeq;
            }

            if (batch.length < commentaryReplayBatchSize) {
              break;
            }
          }
        }

        if (!dispatcher.commentaryPendingWakeup) {
          break;
        }
      }
    } catch (error) {
      deps.logger.error({ err: error, matchId }, 'WebSocket commentary dispatch failed');
    } finally {
      dispatcher.commentaryDispatching = false;
      if (
        dispatcher.connections.size === 0 &&
        !dispatcher.dispatching &&
        !dispatcher.chatDispatching
      ) {
        matchDispatchers.delete(matchId);
      } else if (dispatcher.commentaryPendingWakeup && !stopped) {
        void runCommentaryDispatch(matchId);
      }
    }
  };

  const notifyCommentaryMatch = (matchId: string): void => {
    if (stopped) return;
    const dispatcher = matchDispatchers.get(matchId);
    if (!dispatcher || dispatcher.connections.size === 0) return;

    let hasCommentary = false;
    for (const conn of dispatcher.connections) {
      if (conn.commentary !== null && conn.state !== 'closed') {
        hasCommentary = true;
        break;
      }
    }
    if (!hasCommentary) return;

    if (dispatcher.commentaryDispatching) {
      dispatcher.commentaryPendingWakeup = true;
      return;
    }
    void runCommentaryDispatch(matchId);
  };

  const notifyChatMatch = (matchId: string): void => {
    if (stopped) return;
    const dispatcher = matchDispatchers.get(matchId);
    if (!dispatcher || dispatcher.connections.size === 0) return;

    let hasChat = false;
    for (const conn of dispatcher.connections) {
      if (conn.chat !== null && conn.state !== 'closed') {
        hasChat = true;
        break;
      }
    }
    if (!hasChat) return;

    if (dispatcher.chatDispatching) {
      dispatcher.chatPendingWakeup = true;
      return;
    }
    void runChatDispatch(matchId);
  };

  const notifyMatch = (
    matchId: string,
    predictionUpdate?: PredictionSettlementNotification | null,
    committedFrame?: WsBallFrame,
  ): void => {
    if (stopped) return;
    const dispatcher = matchDispatchers.get(matchId);
    if (!dispatcher || dispatcher.connections.size === 0) return;

    if (predictionUpdate) {
      const frame = toPredictionsUpdatedFrame(predictionUpdate);
      for (const conn of dispatcher.connections) {
        if (conn.subscribePredictions && conn.state !== 'closed') {
          conn.pendingPredictionUpdate = coalescePredictionUpdate(
            conn.pendingPredictionUpdate,
            frame,
          );
        }
      }
    }

    // The simulator already supplies the committed public row. Avoid two
    // database round trips on the latency-sensitive live path.
    if (committedFrame && !broadcastBall(committedFrame, dispatcher.connections)) return;

    if (dispatcher.dispatching) {
      dispatcher.pendingWakeup = true;
      return;
    }
    void runMatchDispatch(matchId);
  };

  const handleUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer): void => {
    if (stopped) {
      writeHttpRejection(socket, 503, 'Service Unavailable', 'SERVER_SHUTTING_DOWN', 'Server is shutting down.');
      return;
    }

    let parsed;
    try {
      parsed = parseWsUpgradeRequest(req);
    } catch (error) {
      if (error instanceof AppError) {
        const statusText = error.statusCode === 404 ? 'Not Found' : 'Bad Request';
        writeHttpRejection(socket, error.statusCode, statusText, error.code, error.message);
        return;
      }
      writeHttpRejection(socket, 400, 'Bad Request', 'VALIDATION_ERROR', 'Invalid WebSocket request.');
      return;
    }

    void (async () => {
      try {
        const highWaterSeq = await getMatchHighWaterSeq(deps.pool, parsed.matchId);
        if (stopped || socket.destroyed) {
          socket.destroy();
          return;
        }

        if (highWaterSeq === null) {
          writeHttpRejection(
            socket,
            404,
            'Not Found',
            'MATCH_NOT_FOUND',
            `Match "${parsed.matchId}" was not found.`,
          );
          return;
        }

        const chatHighWaterSeq = parsed.subscribeChat
          ? await getChatHighWaterSeq(deps.pool, parsed.matchId)
          : null;

        const commentaryHighWaterSeq = parsed.subscribeCommentary
          ? await getCommentaryHighWaterSeq(deps.pool, parsed.matchId)
          : null;

        if (stopped || socket.destroyed) {
          socket.destroy();
          return;
        }

        wss.handleUpgrade(req, socket, head, (ws) => {
          // Keep an error handler even on connections rejected after upgrade.
          ws.on('error', (err) => {
            deps.logger.debug({ err, matchId: parsed.matchId }, 'WebSocket client error');
          });

          if (stopped) {
            ws.close(1001, 'Server shutting down');
            return;
          }

          if (parsed.since !== null && parsed.since > highWaterSeq) {
            const errFrame: WsErrorFrame = {
              type: 'error',
              code: 'CURSOR_AHEAD_OF_MATCH',
              message: `Requested cursor (${parsed.since}) is ahead of match sequence (${highWaterSeq}). Refetch the scorecard and reset.`,
              latestSeq: highWaterSeq,
            };
            ws.send(JSON.stringify(errFrame), () => {
              ws.close(4009, 'Cursor ahead of match sequence');
            });
            return;
          }

          const initialCursor = parsed.since === null ? highWaterSeq : parsed.since;
          const needsReplay = initialCursor < highWaterSeq;

          let chatState: ChatConnectionState | null = null;
          let sendChatResetFrame: WsChatResetFrame | null = null;
          let chatNeedsReplay = false;
          const resolvedChatHighWater = chatHighWaterSeq ?? 0;

          if (parsed.subscribeChat) {
            if (parsed.chatSince !== null && parsed.chatSince > resolvedChatHighWater) {
              // Keep the healthy cricket connection alive; reset chat cursor to live edge.
              sendChatResetFrame = {
                type: 'chat_reset',
                matchId: parsed.matchId,
                reason: 'CURSOR_AHEAD',
                latestChatSeq: resolvedChatHighWater,
              };
              chatState = {
                cursor: resolvedChatHighWater,
                phase: 'live',
                replayPendingNotify: false,
              };
            } else {
              const initialChatCursor =
                parsed.chatSince === null ? resolvedChatHighWater : parsed.chatSince;
              chatNeedsReplay = initialChatCursor < resolvedChatHighWater;
              chatState = {
                cursor: initialChatCursor,
                phase: chatNeedsReplay ? 'replaying' : 'live',
                replayPendingNotify: false,
              };
            }
          }

          let commentaryState: CommentaryConnectionState | null = null;
          let sendCommentaryResetFrame: WsCommentaryResetFrame | null = null;
          let commentaryNeedsReplay = false;
          const resolvedCommentaryHighWater = commentaryHighWaterSeq ?? 0;

          if (parsed.subscribeCommentary) {
            if (
              parsed.commentarySince !== null &&
              parsed.commentarySince > resolvedCommentaryHighWater
            ) {
              sendCommentaryResetFrame = {
                type: 'commentary_reset',
                matchId: parsed.matchId,
                reason: 'CURSOR_AHEAD',
                latestCommentarySeq: resolvedCommentaryHighWater,
              };
              commentaryState = {
                cursor: resolvedCommentaryHighWater,
                phase: 'live',
                replayPendingNotify: false,
              };
            } else {
              const initialCommentaryCursor =
                parsed.commentarySince === null
                  ? resolvedCommentaryHighWater
                  : parsed.commentarySince;
              commentaryNeedsReplay =
                initialCommentaryCursor < resolvedCommentaryHighWater;
              commentaryState = {
                cursor: initialCommentaryCursor,
                phase: commentaryNeedsReplay ? 'replaying' : 'live',
                replayPendingNotify: false,
              };
            }
          }

          const conn: WsConnection = {
            id: nextConnId++,
            matchId: parsed.matchId,
            socket: ws,
            subscribePredictions: parsed.subscribePredictions,
            subscribeSummaries: parsed.subscribeSummaries,
            cursor: initialCursor,
            state: needsReplay ? 'replaying' : 'live',
            replayPendingNotify: false,
            pendingPredictionUpdate: null,
            pendingSummaryUpdates: [],
            chat: chatState,
            commentary: commentaryState,
            isAlive: true,
          };

          const dispatcher = getOrCreateDispatcher(parsed.matchId);
          dispatcher.connections.add(conn);

          ws.on('pong', () => {
            conn.isAlive = true;
          });

          ws.on('close', () => {
            cleanupConnection(conn);
          });

          ws.on('error', () => {
            cleanupConnection(conn);
          });

          ws.on('message', () => {
            cleanupConnection(conn);
            ws.close(1008, 'This endpoint only sends match updates');
          });

          if (sendChatResetFrame) {
            trySendImmediate(conn, JSON.stringify(sendChatResetFrame));
          }

          if (sendCommentaryResetFrame) {
            trySendImmediate(conn, JSON.stringify(sendCommentaryResetFrame));
          }

          if (needsReplay) {
            void pumpReplay(conn, highWaterSeq);
          } else {
            // A commit may have landed after the upgrade read and before registration.
            notifyMatch(conn.matchId);
          }

          if (conn.chat) {
            if (chatNeedsReplay) {
              void pumpChatReplay(conn, resolvedChatHighWater);
            } else {
              notifyChatMatch(conn.matchId);
            }
          }

          if (conn.commentary) {
            if (commentaryNeedsReplay) {
              void pumpCommentaryReplay(conn, resolvedCommentaryHighWater);
            } else {
              notifyCommentaryMatch(conn.matchId);
            }
          }
        });
      } catch (error) {
        deps.logger.error({ err: error, matchId: parsed.matchId }, 'WebSocket upgrade failed');
        writeHttpRejection(socket, 500, 'Internal Server Error', 'INTERNAL_ERROR', 'WebSocket upgrade failed.');
      }
    })();
  };

  const unsubscribeSimulator = deps.simulatorService
    ? deps.simulatorService.onDeliveryCommitted((event) => {
        notifyMatch(event.matchId, event.predictionUpdate, { type: 'ball', ...event.ball });
      })
    : undefined;

  const unsubscribeChat = deps.chatService
    ? deps.chatService.onMessageCommitted((event) => {
        notifyChatMatch(event.matchId);
      })
    : undefined;

  const unsubscribeCommentary = deps.commentaryWorker
    ? deps.commentaryWorker.onCommentaryUpdated((event) => {
        notifyCommentaryMatch(event.matchId);
      })
    : undefined;

  const notifySummaryUpdate = (event: InningsSummaryUpdateEvent): void => {
    if (stopped) return;
    const dispatcher = matchDispatchers.get(event.matchId);
    if (!dispatcher || dispatcher.connections.size === 0) return;
    const frame: WsInningsSummaryUpdatedFrame = {
      type: 'innings_summary_updated',
      matchId: event.matchId,
      cycleNumber: event.cycleNumber,
      innings: event.innings,
      endSeq: event.endSeq,
      status: event.status,
      source: event.source,
      revision: event.revision,
    };
    for (const conn of dispatcher.connections) {
      if (!conn.subscribeSummaries || conn.state === 'closed') continue;
      const idx = conn.pendingSummaryUpdates.findIndex(
        (f) => f.cycleNumber === frame.cycleNumber && f.innings === frame.innings,
      );
      if (idx >= 0) {
        conn.pendingSummaryUpdates[idx] = frame;
      } else {
        conn.pendingSummaryUpdates.push(frame);
      }
      flushPendingSummaryUpdates(conn);
    }
  };

  const unsubscribeSummary = deps.inningsSummaryWorker
    ? deps.inningsSummaryWorker.onSummaryUpdated((event) => {
        notifySummaryUpdate(event);
      })
    : undefined;

  const heartbeatTimer = setInterval(() => {
    for (const dispatcher of matchDispatchers.values()) {
      for (const conn of dispatcher.connections) {
        if (!conn.isAlive) {
          deps.logger.info({ connId: conn.id, matchId: conn.matchId }, 'Terminating unresponsive WebSocket client');
          cleanupConnection(conn);
          conn.socket.terminate();
          continue;
        }
        conn.isAlive = false;
        if (conn.socket.readyState === WebSocket.OPEN) {
          conn.socket.ping();
        }
      }
    }
  }, heartbeatIntervalMs);
  heartbeatTimer.unref();

  const reconcileTimer = setInterval(() => {
    for (const [matchId, dispatcher] of matchDispatchers.entries()) {
      if (dispatcher.connections.size > 0) {
        notifyMatch(matchId);
        notifyChatMatch(matchId);
        notifyCommentaryMatch(matchId);
      }
    }
  }, reconcileIntervalMs);
  reconcileTimer.unref();

  if (deps.server) {
    deps.server.on('upgrade', handleUpgrade);
  }

  const stop = async (): Promise<void> => {
    if (stopped) return;
    stopped = true;

    clearInterval(heartbeatTimer);
    clearInterval(reconcileTimer);
    unsubscribeSimulator?.();
    unsubscribeChat?.();
    unsubscribeCommentary?.();
    unsubscribeSummary?.();

    if (deps.server) {
      deps.server.off('upgrade', handleUpgrade);
    }

    matchDispatchers.clear();

    // The server tracks sockets throughout the close handshake, including
    // slow consumers that have already been removed from the dispatcher.
    const deadline = setTimeout(() => {
      for (const socket of wss.clients) socket.terminate();
    }, SHUTDOWN_GRACE_MS);
    deadline.unref();

    await new Promise<void>((resolve) => {
      wss.close(() => {
        clearTimeout(deadline);
        resolve();
      });
      for (const socket of wss.clients) {
        if (socket.readyState === WebSocket.OPEN) {
          socket.close(1001, 'Server shutting down');
        }
      }
    });
  };

  const getStats = (): WsHubStats => {
    let totalConnections = 0;
    for (const dispatcher of matchDispatchers.values()) {
      totalConnections += dispatcher.connections.size;
    }
    return {
      activeMatches: matchDispatchers.size,
      totalConnections,
    };
  };

  return {
    handleUpgrade,
    notifyMatch,
    notifyChatMatch,
    notifyCommentaryMatch,
    notifySummaryUpdate,
    stop,
    getStats,
  };
}
