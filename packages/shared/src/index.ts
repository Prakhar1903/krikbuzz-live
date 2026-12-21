export const USER_ROLES = ['fan', 'admin'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const MATCH_FORMATS = ['T20', 'ODI', 'TEST'] as const;
export type MatchFormat = (typeof MATCH_FORMATS)[number];

export const MATCH_STATUSES = ['scheduled', 'live', 'completed'] as const;
export type MatchStatus = (typeof MATCH_STATUSES)[number];

export const CYCLE_STATUSES = ['active', 'completed', 'aborted'] as const;
export type CycleStatus = (typeof CYCLE_STATUSES)[number];

export const EXTRAS_TYPES = ['wide', 'no_ball', 'bye', 'leg_bye', 'penalty'] as const;
export type ExtrasType = (typeof EXTRAS_TYPES)[number];

export const COMMENTARY_STATUSES = ['pending', 'ready', 'failed'] as const;
export type CommentaryStatus = (typeof COMMENTARY_STATUSES)[number];

export const DEMO_MATCH_ID = 'demo';

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
}

export interface AuthResponse {
  token: string;
  user: PublicUser;
}

export interface PublicMatch {
  id: string;
  teamA: string;
  teamB: string;
  format: MatchFormat;
  venue: string;
  status: MatchStatus;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}
