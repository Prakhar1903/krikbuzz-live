import { z } from 'zod';
import { ASK_INTENTS, ASK_SCOPES } from './ask.types.js';

export const ASK_MAX_QUESTION_LENGTH = 300;
export const ASK_MAX_WINDOW = 30;

export const askContextInputSchema = z.strictObject({
  cycleNumber: z.number().int().positive().max(1_000_000).optional(),
  playerId: z.string().trim().min(1).max(32).optional(),
  teamId: z.enum(['india', 'australia']).optional(),
  innings: z.union([z.literal(1), z.literal(2)]).optional(),
});

export const askRequestSchema = z.strictObject({
  question: z
    .string({ error: 'Question must be a string.' })
    .trim()
    .min(1, 'Question cannot be empty.')
    .max(
      ASK_MAX_QUESTION_LENGTH,
      `Question cannot exceed ${ASK_MAX_QUESTION_LENGTH} characters.`,
    ),
  context: askContextInputSchema.optional(),
});

export type AskRequestInput = z.infer<typeof askRequestSchema>;

export const geminiAskPlanSchema = z.strictObject({
  intent: z.enum(ASK_INTENTS),
  scope: z.enum(ASK_SCOPES),
  team: z.enum(['india', 'australia']).nullable(),
  player: z.string().trim().max(80).nullable(),
  secondPlayer: z.string().trim().max(80).nullable(),
  innings: z.union([z.literal(1), z.literal(2)]).nullable(),
  over: z.number().int().min(1).max(20).nullable(),
  window: z.number().int().min(1).max(ASK_MAX_WINDOW).nullable(),
});

export type GeminiAskPlanPayload = z.infer<typeof geminiAskPlanSchema>;

export const geminiAskPlanJsonSchema: Record<string, unknown> = {
  type: 'object',
  properties: {
    intent: { type: 'string', enum: [...ASK_INTENTS] },
    scope: { type: 'string', enum: [...ASK_SCOPES] },
    team: { type: ['string', 'null'], enum: ['india', 'australia', null] },
    player: { type: ['string', 'null'] },
    secondPlayer: { type: ['string', 'null'] },
    innings: { type: ['integer', 'null'], enum: [1, 2, null] },
    over: { type: ['integer', 'null'] },
    window: { type: ['integer', 'null'] },
  },
  required: ['intent', 'scope', 'team', 'player', 'secondPlayer', 'innings', 'over', 'window'],
  additionalProperties: false,
};
