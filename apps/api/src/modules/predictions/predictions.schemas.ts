import { z } from 'zod';

/**
 * Mandatory request contract for POST /api/matches/:id/predictions.
 * Follows zero-based over numbering (0 = Over 1, 7 = Over 8, 19 = Over 20).
 * Rejects unknown/protected fields such as userId, status, points, or role.
 */
export const submitPredictionSchema = z.strictObject({
  innings: z.union([z.literal(1), z.literal(2)]),
  over: z.number().int().min(0).max(19),
  bucket: z.enum(['0-5', '6-10', '11+']),
  expectedCycleNumber: z.number().int().positive().optional(),
});

export type SubmitPredictionInput = z.infer<typeof submitPredictionSchema>;
