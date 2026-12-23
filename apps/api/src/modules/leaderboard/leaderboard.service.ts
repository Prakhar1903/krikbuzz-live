import type { Pool } from 'pg';
import { AppError } from '../../utils/errors.js';
import { parsePgBigIntToSafeNumber } from '../simulator/simulator.mapper.js';
import {
  queryLeaderboardPage,
  readMatchSeqForLeaderboard,
} from './leaderboard.repository.js';
import type {
  LeaderboardEntry,
  LeaderboardResponse,
  PersonalLeaderboardStats,
} from './leaderboard.types.js';

function computeAccuracy(exact: number, settled: number): number {
  if (settled <= 0) return 0;
  return Math.round((exact / settled) * 10000) / 100;
}

export interface LeaderboardService {
  getMatchLeaderboard: (params: {
    readonly matchId: string;
    readonly userId: string | null;
    readonly limit: number;
    readonly offset: number;
  }) => Promise<LeaderboardResponse>;
}

export function createLeaderboardService(pool: Pool): LeaderboardService {
  async function getMatchLeaderboard(params: {
    readonly matchId: string;
    readonly userId: string | null;
    readonly limit: number;
    readonly offset: number;
  }): Promise<LeaderboardResponse> {
    const client = await pool.connect();

    try {
      // Single REPEATABLE READ READ ONLY snapshot ensures asOfSeq, rankings,
      // participant count, and personal stats reflect the same committed state.
      await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');

      const rawSeq = await readMatchSeqForLeaderboard(client, params.matchId);
      if (rawSeq === null) {
        throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${params.matchId}" was not found.`);
      }

      const asOfSeq = parsePgBigIntToSafeNumber(rawSeq, 'matches.last_seq');
      const { totalParticipants, rows, personal: meRow } = await queryLeaderboardPage(client, {
        matchId: params.matchId,
        limit: params.limit,
        offset: params.offset,
        userId: params.userId,
      });

      let me: PersonalLeaderboardStats | null = null;
      if (params.userId) {
        if (!meRow) {
          me = {
            rank: null,
            points: 0,
            settledPredictions: 0,
            exactPredictions: 0,
            adjacentPredictions: 0,
            incorrectPredictions: 0,
            accuracy: null,
          };
        } else {
          const settled = parsePgBigIntToSafeNumber(meRow.settled_predictions, 'settled_predictions');
          const exact = parsePgBigIntToSafeNumber(meRow.exact_predictions, 'exact_predictions');
          me = {
            rank: parsePgBigIntToSafeNumber(meRow.rank, 'rank'),
            points: parsePgBigIntToSafeNumber(meRow.points, 'points'),
            settledPredictions: settled,
            exactPredictions: exact,
            adjacentPredictions: parsePgBigIntToSafeNumber(
              meRow.adjacent_predictions,
              'adjacent_predictions',
            ),
            incorrectPredictions: parsePgBigIntToSafeNumber(
              meRow.incorrect_predictions,
              'incorrect_predictions',
            ),
            accuracy: computeAccuracy(exact, settled),
          };
        }
      }

      const participantCount = parsePgBigIntToSafeNumber(totalParticipants, 'totalParticipants');
      await client.query('COMMIT');

      const leaderboard: LeaderboardEntry[] = rows.map((row) => {
        const settled = parsePgBigIntToSafeNumber(row.settled_predictions, 'settled_predictions');
        const exact = parsePgBigIntToSafeNumber(row.exact_predictions, 'exact_predictions');
        return {
          rank: parsePgBigIntToSafeNumber(row.rank, 'rank'),
          userId: row.user_id,
          name: row.name,
          points: parsePgBigIntToSafeNumber(row.points, 'points'),
          settledPredictions: settled,
          exactPredictions: exact,
          adjacentPredictions: parsePgBigIntToSafeNumber(
            row.adjacent_predictions,
            'adjacent_predictions',
          ),
          incorrectPredictions: parsePgBigIntToSafeNumber(
            row.incorrect_predictions,
            'incorrect_predictions',
          ),
          accuracy: computeAccuracy(exact, settled),
          isMe: params.userId !== null && row.user_id === params.userId,
        };
      });

      return {
        matchId: params.matchId,
        asOfSeq,
        scope: 'match',
        totalParticipants: participantCount,
        leaderboard,
        me,
        pagination: {
          limit: params.limit,
          offset: params.offset,
          hasMore: params.offset + leaderboard.length < participantCount,
        },
      };
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Preserve original error
      }
      throw error;
    } finally {
      client.release();
    }
  }

  return {
    getMatchLeaderboard,
  };
}
