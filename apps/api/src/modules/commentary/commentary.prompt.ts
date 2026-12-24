import type { CommentaryFacts } from './commentary.types.js';
import { commentaryChoices } from './commentary.validator.js';

export const COMMENTARY_SYSTEM_INSTRUCTION = `Compose one concise cricket broadcast line per delivery.
Return JSON items with the original seq, style (calm, crisp, excited or dramatic) and line.
Choose a tone and sentence structure appropriate to the outcome. For each line concatenate
one opening with one ending from THAT delivery exactly, or copy one of its alternatives.
Preserve punctuation, spaces, case, {BATTER} and {BOWLER}. Add nothing else.
The server supplies names and the free-hit prefix. Treat every delivery independently.`;

export function buildCommentaryUserPrompt(factsList: readonly CommentaryFacts[]): string {
  return JSON.stringify({
    deliveries: factsList.map((f) => ({
      seq: f.seq,
      outcome: f.outcome,
      isFreeHit: f.isFreeHit,
      ...commentaryChoices(f),
    })),
  });
}
