import { z } from 'zod';

export const COMMENTARY_MAX_CODE_POINTS = 180;
export const MAX_COMMENTARY_BATCH_SIZE = 6;

export const commentaryStyleSchema = z.enum(['calm', 'crisp', 'excited', 'dramatic']);

export const commentaryItemSchema = z.strictObject({
  seq: z.number().int().positive(),
  style: commentaryStyleSchema,
  line: z.string().min(4).max(320),
});

// Separate framing from item validation to preserve valid siblings.
export const commentaryEnvelopeSchema = z.strictObject({
  items: z.array(z.unknown()).min(1).max(MAX_COMMENTARY_BATCH_SIZE),
});
export const commentarySequenceSchema = commentaryItemSchema.pick({ seq: true }).strip();

export const commentaryBatchResponseSchema = z.strictObject({
  items: z.array(commentaryItemSchema).min(1).max(MAX_COMMENTARY_BATCH_SIZE),
});

export type CommentaryModelItem = z.infer<typeof commentaryItemSchema>;
export type CommentaryModelBatchResponse = z.infer<typeof commentaryBatchResponseSchema>;

export const commentaryResponseJsonSchema: Record<string, unknown> = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      minItems: 1,
      maxItems: MAX_COMMENTARY_BATCH_SIZE,
      items: {
        type: 'object',
        properties: {
          seq: { type: 'integer' },
          style: {
            type: 'string',
            enum: ['calm', 'crisp', 'excited', 'dramatic'],
          },
          line: { type: 'string' },
        },
        required: ['seq', 'style', 'line'],
        additionalProperties: false,
      },
    },
  },
  required: ['items'],
  additionalProperties: false,
};
