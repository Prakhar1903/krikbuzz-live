import type { PublicChatMessage } from '../types/chat';
import type { ChatMoment } from './chatMoments';

export type ChatTimelineItem =
  | {
      readonly type: 'message';
      readonly key: string;
      readonly message: PublicChatMessage;
    }
  | {
      readonly type: 'moment';
      readonly key: string;
      readonly moment: ChatMoment;
      readonly collapsedEarlierCount: number;
    };

export const DEFAULT_MAX_HISTORICAL_MOMENTS = 12;

function safeTimeMs(iso: string): number {
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? 0 : ms;
}

/**
 * Presentation-only merge of two independently ordered streams:
 * - Chat messages (canonical chatSeq order)
 * - Cricket moments (canonical ballSeq order)
 *
 * Uses timestamps solely for approximate visual interleaving without ever
 * reordering messages relative to each other or moments relative to each other.
 * Consecutive moments with no intervening messages collapse to the latest
 * moment in that run with an earlier-count indicator so newer action stays fresh.
 */
export function mergeChatTimeline(params: {
  readonly messages: readonly PublicChatMessage[];
  readonly moments: readonly ChatMoment[];
  readonly maxMoments?: number;
}): ChatTimelineItem[] {
  const { messages, moments, maxMoments = DEFAULT_MAX_HISTORICAL_MOMENTS } = params;

  if (messages.length === 0) {
    return [];
  }

  if (moments.length === 0) {
    return messages.map((message) => ({
      type: 'message',
      key: `msg:${message.id}`,
      message,
    }));
  }

  const firstMsgMs = safeTimeMs(messages[0]!.createdAt) - 30_000;
  const relevantMoments = moments
    .filter((m) => safeTimeMs(m.createdAt) >= firstMsgMs)
    .slice(-maxMoments);

  if (relevantMoments.length === 0) {
    return messages.map((message) => ({
      type: 'message',
      key: `msg:${message.id}`,
      message,
    }));
  }

  const rawItems: ChatTimelineItem[] = [];
  let mi = 0;
  let ki = 0;

  while (mi < messages.length && ki < relevantMoments.length) {
    const msg = messages[mi]!;
    const mom = relevantMoments[ki]!;
    const msgMs = safeTimeMs(msg.createdAt);
    const momMs = safeTimeMs(mom.createdAt);

    if (momMs <= msgMs) {
      rawItems.push({
        type: 'moment',
        key: mom.id,
        moment: mom,
        collapsedEarlierCount: 0,
      });
      ki += 1;
    } else {
      rawItems.push({ type: 'message', key: `msg:${msg.id}`, message: msg });
      mi += 1;
    }
  }

  while (mi < messages.length) {
    const msg = messages[mi]!;
    rawItems.push({ type: 'message', key: `msg:${msg.id}`, message: msg });
    mi += 1;
  }

  while (ki < relevantMoments.length) {
    const mom = relevantMoments[ki]!;
    rawItems.push({
      type: 'moment',
      key: mom.id,
      moment: mom,
      collapsedEarlierCount: 0,
    });
    ki += 1;
  }

  // Collapse consecutive moments with no intervening messages to the latest
  // moment in the run, preserving an accurate count of earlier collapsed moments.
  const collapsed: ChatTimelineItem[] = [];
  for (const item of rawItems) {
    if (item.type === 'message') {
      collapsed.push(item);
      continue;
    }
    const prev = collapsed[collapsed.length - 1];
    if (prev && prev.type === 'moment') {
      collapsed[collapsed.length - 1] = {
        ...item,
        collapsedEarlierCount: prev.collapsedEarlierCount + 1,
      };
    } else {
      collapsed.push(item);
    }
  }

  return collapsed;
}
