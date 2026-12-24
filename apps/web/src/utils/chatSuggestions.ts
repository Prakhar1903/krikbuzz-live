import type { PublicBall } from '../types/liveMatch';
import type {
  ChatDeliveryReference,
  DeliveryReactionSnapshot,
} from './chatDeliveryReference';

export interface ChatSuggestion {
  readonly id: string;
  readonly label: string;
  readonly insertText: string;
  readonly ariaLabel: string;
}

export interface ContextualSuggestionsResult {
  readonly contextLabel: string;
  readonly suggestions: readonly ChatSuggestion[];
}

const GENERIC_CRICKET_SUGGESTIONS: readonly ChatSuggestion[] = [
  {
    id: 'gen-1',
    label: 'Come on! 🏏',
    insertText: 'Come on! 🏏',
    ariaLabel: 'Insert suggestion: Come on!',
  },
  {
    id: 'gen-2',
    label: 'Great contest!',
    insertText: 'Great contest!',
    ariaLabel: 'Insert suggestion: Great contest!',
  },
  {
    id: 'gen-3',
    label: 'What a match! 🔥',
    insertText: 'What a match! 🔥',
    ariaLabel: 'Insert suggestion: What a match!',
  },
];

function snapshotFromBall(ball: PublicBall): DeliveryReactionSnapshot {
  return {
    seq: ball.seq,
    label: ball.label,
    over: ball.over,
    isWicket: ball.isWicket,
    isFreeHit: ball.isFreeHit,
    boundary: ball.boundary,
    isLegal: ball.isLegal,
    totalRuns: ball.totalRuns,
    legalBallsAfter: ball.scoreAfter.legalBalls,
  };
}

function suggestionsForSnapshot(
  snap: DeliveryReactionSnapshot,
  allowFreeHitPending: boolean,
): readonly ChatSuggestion[] {
  if (allowFreeHitPending) {
    return [
      {
        id: `fh-1:${snap.seq}`,
        label: 'Free hit! 👀',
        insertText: 'Free hit! 👀',
        ariaLabel: `Insert suggestion: Free hit after ${snap.label}`,
      },
      {
        id: `fh-2:${snap.seq}`,
        label: 'Go big!',
        insertText: 'Go big!',
        ariaLabel: 'Insert suggestion: Go big for upcoming free hit',
      },
    ];
  }

  if (snap.isWicket && !snap.isFreeHit) {
    return [
      {
        id: `w-1:${snap.seq}`,
        label: 'What a delivery!',
        insertText: 'What a delivery!',
        ariaLabel: `Insert reaction for wicket at ${snap.label}: What a delivery!`,
      },
      {
        id: `w-2:${snap.seq}`,
        label: 'Big wicket!',
        insertText: 'Big wicket!',
        ariaLabel: `Insert reaction for wicket at ${snap.label}: Big wicket!`,
      },
      {
        id: `w-3:${snap.seq}`,
        label: 'Game on!',
        insertText: 'Game on!',
        ariaLabel: `Insert reaction for wicket at ${snap.label}: Game on!`,
      },
    ];
  }

  if (snap.boundary === 6) {
    return [
      {
        id: `6-1:${snap.seq}`,
        label: 'What a six! 🔥',
        insertText: 'What a six! 🔥',
        ariaLabel: `Insert reaction for six at ${snap.label}: What a six!`,
      },
      {
        id: `6-2:${snap.seq}`,
        label: 'Absolutely massive!',
        insertText: 'Absolutely massive!',
        ariaLabel: `Insert reaction for six at ${snap.label}: Absolutely massive!`,
      },
      {
        id: `6-3:${snap.seq}`,
        label: 'Out of the park!',
        insertText: 'Out of the park!',
        ariaLabel: `Insert reaction for six at ${snap.label}: Out of the park!`,
      },
    ];
  }

  if (snap.boundary === 4) {
    return [
      {
        id: `4-1:${snap.seq}`,
        label: 'Beautiful timing 👏',
        insertText: 'Beautiful timing 👏',
        ariaLabel: `Insert reaction for four at ${snap.label}: Beautiful timing`,
      },
      {
        id: `4-2:${snap.seq}`,
        label: 'What a shot!',
        insertText: 'What a shot!',
        ariaLabel: `Insert reaction for four at ${snap.label}: What a shot!`,
      },
      {
        id: `4-3:${snap.seq}`,
        label: 'Class!',
        insertText: 'Class!',
        ariaLabel: `Insert reaction for four at ${snap.label}: Class!`,
      },
    ];
  }

  if (snap.isLegal && snap.legalBallsAfter % 6 === 0) {
    return [
      {
        id: `ov-1:${snap.seq}`,
        label: 'What an over!',
        insertText: 'What an over!',
        ariaLabel: `Insert reaction for end of over ${snap.over + 1}: What an over!`,
      },
      {
        id: `ov-2:${snap.seq}`,
        label: 'This is getting interesting.',
        insertText: 'This is getting interesting.',
        ariaLabel: `Insert reaction for end of over ${snap.over + 1}: This is getting interesting.`,
      },
    ];
  }

  if (snap.isLegal && snap.totalRuns === 0) {
    return [
      {
        id: `dot-1:${snap.seq}`,
        label: 'Pressure building 👀',
        insertText: 'Pressure building 👀',
        ariaLabel: `Insert reaction for dot ball at ${snap.label}: Pressure building`,
      },
      {
        id: `dot-2:${snap.seq}`,
        label: 'Good bowling!',
        insertText: 'Good bowling!',
        ariaLabel: `Insert reaction for dot ball at ${snap.label}: Good bowling!`,
      },
      {
        id: `dot-3:${snap.seq}`,
        label: 'Tight over!',
        insertText: 'Tight over!',
        ariaLabel: `Insert reaction for dot ball at ${snap.label}: Tight over!`,
      },
    ];
  }

  return [
    {
      id: `run-1:${snap.seq}`,
      label: 'Smart cricket 👏',
      insertText: 'Smart cricket 👏',
      ariaLabel: `Insert reaction for ${snap.label}: Smart cricket`,
    },
    {
      id: `run-2:${snap.seq}`,
      label: 'Keep the scoreboard ticking!',
      insertText: 'Keep the scoreboard ticking!',
      ariaLabel: `Insert reaction for ${snap.label}: Keep the scoreboard ticking!`,
    },
  ];
}

export function deriveContextualSuggestions(params: {
  readonly selectedReference?: ChatDeliveryReference | null;
  readonly latestBall: PublicBall | null;
  readonly freeHitPending?: boolean;
}): ContextualSuggestionsResult {
  const { selectedReference = null, latestBall, freeHitPending = false } = params;

  // Priority 1: Explicitly selected delivery reference (never overridden by live balls or freeHitPending).
  if (selectedReference) {
    return {
      contextLabel: `Reacting to ${selectedReference.label} · ${selectedReference.outcomeLabel}`,
      suggestions: suggestionsForSnapshot(selectedReference.deliverySnapshot, false),
    };
  }

  // Priority 2: Latest available live delivery.
  if (latestBall) {
    return {
      contextLabel: `Latest ball · ${latestBall.label}`,
      suggestions: suggestionsForSnapshot(snapshotFromBall(latestBall), freeHitPending),
    };
  }

  // Priority 3: Generic cricket fallback.
  return {
    contextLabel: 'Match reactions',
    suggestions: GENERIC_CRICKET_SUGGESTIONS,
  };
}
