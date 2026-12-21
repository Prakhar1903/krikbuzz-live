import { z } from 'zod';
import { normalizeEmail } from '../../utils/email.js';

export const signupSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Name must be between 2 and 60 characters.')
    .max(60, 'Name must be between 2 and 60 characters.'),
  email: z.string().trim().email('A valid email address is required.').transform(normalizeEmail),
  password: z
    .string()
    .min(8, 'Password must be between 8 and 128 characters.')
    .max(128, 'Password must be between 8 and 128 characters.'),
});

export const loginSchema = z.object({
  email: z.string().trim().email('A valid email address is required.').transform(normalizeEmail),
  password: z
    .string()
    .min(1, 'Password is required.')
    .max(128, 'Password must be at most 128 characters.'),
});

export type SignupInput = z.infer<typeof signupSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
