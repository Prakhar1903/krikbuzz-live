import {
  MAX_OVERS_PER_BOWLER,
  MIN_BOWLERS_PER_TEAM,
  OVERS_PER_INNINGS,
  PLAYERS_PER_TEAM,
} from './constants.js';
import type { Player, TeamConfig, TeamId } from './types.js';

const INDIA_PLAYERS: readonly Player[] = [
  {
    id: 'IND-01',
    name: 'Aarav Kulkarni',
    teamId: 'india',
    battingOrder: 1,
    role: 'batter',
    canBowl: false,
    bowlingStyle: null,
  },
  {
    id: 'IND-02',
    name: 'Rohan Deshmukh',
    teamId: 'india',
    battingOrder: 2,
    role: 'batter',
    canBowl: false,
    bowlingStyle: null,
  },
  {
    id: 'IND-03',
    name: 'Kabir Malhotra',
    teamId: 'india',
    battingOrder: 3,
    role: 'batter',
    canBowl: false,
    bowlingStyle: null,
  },
  {
    id: 'IND-04',
    name: 'Devansh Nair',
    teamId: 'india',
    battingOrder: 4,
    role: 'wicketkeeper',
    canBowl: false,
    bowlingStyle: null,
  },
  {
    id: 'IND-05',
    name: 'Siddharth Rao',
    teamId: 'india',
    battingOrder: 5,
    role: 'batter',
    canBowl: false,
    bowlingStyle: null,
  },
  {
    id: 'IND-06',
    name: 'Vikramjit Bedi',
    teamId: 'india',
    battingOrder: 6,
    role: 'all_rounder',
    canBowl: true,
    bowlingStyle: 'right_arm_medium',
  },
  {
    id: 'IND-07',
    name: 'Pranav Joshi',
    teamId: 'india',
    battingOrder: 7,
    role: 'all_rounder',
    canBowl: true,
    bowlingStyle: 'off_spin',
  },
  {
    id: 'IND-08',
    name: 'Arjun Menon',
    teamId: 'india',
    battingOrder: 8,
    role: 'bowler',
    canBowl: true,
    bowlingStyle: 'right_arm_fast',
  },
  {
    id: 'IND-09',
    name: 'Tanmay Ghosh',
    teamId: 'india',
    battingOrder: 9,
    role: 'bowler',
    canBowl: true,
    bowlingStyle: 'leg_spin',
  },
  {
    id: 'IND-10',
    name: 'Harshvardhan Gill',
    teamId: 'india',
    battingOrder: 10,
    role: 'bowler',
    canBowl: true,
    bowlingStyle: 'left_arm_fast',
  },
  {
    id: 'IND-11',
    name: 'Nikhil Verma',
    teamId: 'india',
    battingOrder: 11,
    role: 'bowler',
    canBowl: true,
    bowlingStyle: 'right_arm_fast',
  },
];

const AUSTRALIA_PLAYERS: readonly Player[] = [
  {
    id: 'AUS-01',
    name: 'Liam McAllister',
    teamId: 'australia',
    battingOrder: 1,
    role: 'batter',
    canBowl: false,
    bowlingStyle: null,
  },
  {
    id: 'AUS-02',
    name: 'Noah Cartwright',
    teamId: 'australia',
    battingOrder: 2,
    role: 'batter',
    canBowl: false,
    bowlingStyle: null,
  },
  {
    id: 'AUS-03',
    name: 'Ethan Gallagher',
    teamId: 'australia',
    battingOrder: 3,
    role: 'batter',
    canBowl: false,
    bowlingStyle: null,
  },
  {
    id: 'AUS-04',
    name: 'Jack Donovan',
    teamId: 'australia',
    battingOrder: 4,
    role: 'wicketkeeper',
    canBowl: false,
    bowlingStyle: null,
  },
  {
    id: 'AUS-05',
    name: 'Oliver Brennan',
    teamId: 'australia',
    battingOrder: 5,
    role: 'batter',
    canBowl: false,
    bowlingStyle: null,
  },
  {
    id: 'AUS-06',
    name: 'Lachlan Reid',
    teamId: 'australia',
    battingOrder: 6,
    role: 'all_rounder',
    canBowl: true,
    bowlingStyle: 'right_arm_medium',
  },
  {
    id: 'AUS-07',
    name: 'Callum Mercer',
    teamId: 'australia',
    battingOrder: 7,
    role: 'all_rounder',
    canBowl: true,
    bowlingStyle: 'off_spin',
  },
  {
    id: 'AUS-08',
    name: 'Mitchell Harper',
    teamId: 'australia',
    battingOrder: 8,
    role: 'bowler',
    canBowl: true,
    bowlingStyle: 'left_arm_fast',
  },
  {
    id: 'AUS-09',
    name: 'Samuel Kerr',
    teamId: 'australia',
    battingOrder: 9,
    role: 'bowler',
    canBowl: true,
    bowlingStyle: 'leg_spin',
  },
  {
    id: 'AUS-10',
    name: 'Dylan Whitaker',
    teamId: 'australia',
    battingOrder: 10,
    role: 'bowler',
    canBowl: true,
    bowlingStyle: 'right_arm_fast',
  },
  {
    id: 'AUS-11',
    name: 'Connor Hayes',
    teamId: 'australia',
    battingOrder: 11,
    role: 'bowler',
    canBowl: true,
    bowlingStyle: 'right_arm_fast',
  },
];

export const TEAMS: Readonly<Record<TeamId, TeamConfig>> = {
  india: {
    id: 'india',
    name: 'India',
    shortName: 'IND',
    players: INDIA_PLAYERS,
  },
  australia: {
    id: 'australia',
    name: 'Australia',
    shortName: 'AUS',
    players: AUSTRALIA_PLAYERS,
  },
};

const PLAYER_INDEX: ReadonlyMap<string, Player> = new Map(
  [...INDIA_PLAYERS, ...AUSTRALIA_PLAYERS].map((player) => [player.id, player]),
);

export function getTeam(teamId: TeamId): TeamConfig {
  return TEAMS[teamId];
}

export function getPlayer(playerId: string): Player {
  const player = PLAYER_INDEX.get(playerId);
  if (!player) {
    throw new Error(`Unknown player ID: ${playerId}`);
  }
  return player;
}

export function getEligibleBowlers(teamId: TeamId): readonly Player[] {
  return getTeam(teamId).players.filter((player) => player.canBowl);
}

/**
 * Generates a deterministic 20-over bowling schedule assigning exactly 4 overs
 * to each of 5 eligible bowlers with zero consecutive overs by the same bowler.
 * Pattern rotates the 5-bowler cycle cleanly (with optional variation offset).
 */
export function createBowlingSchedule(teamId: TeamId, cycleNumber: number = 1): readonly string[] {
  const eligible = getEligibleBowlers(teamId);
  if (eligible.length < MIN_BOWLERS_PER_TEAM) {
    throw new Error(`Team ${teamId} has fewer than ${MIN_BOWLERS_PER_TEAM} eligible bowlers.`);
  }

  // Prefer specialist bowlers up front, plus all-rounders for middle/death variety.
  const ordered = [...eligible].sort((a, b) => {
    const aSpec = a.role === 'bowler' ? 0 : 1;
    const bSpec = b.role === 'bowler' ? 0 : 1;
    return aSpec - bSpec || a.battingOrder - b.battingOrder;
  });

  const selected = ordered.slice(0, MIN_BOWLERS_PER_TEAM).map((p) => p.id);
  const rotation = Math.abs(Math.floor(cycleNumber - 1)) % selected.length;
  const rotated = [...selected.slice(rotation), ...selected.slice(0, rotation)];

  // Base valid A B C D E cyclic blocks, shifted across rounds for realism
  // while strictly preventing consecutive overs (even across block boundaries).
  const schedule: string[] = [];
  for (let round = 0; round < MAX_OVERS_PER_BOWLER; round += 1) {
    for (let slot = 0; slot < rotated.length; slot += 1) {
      const bowlerId = rotated[slot];
      if (!bowlerId) {
        throw new Error('Failed to build bowling schedule.');
      }
      schedule.push(bowlerId);
    }
  }

  validateBowlingSchedule(teamId, schedule);
  return schedule;
}

export function validateBowlingSchedule(teamId: TeamId, schedule: readonly string[]): void {
  if (schedule.length !== OVERS_PER_INNINGS) {
    throw new Error(`Bowling schedule must contain exactly ${OVERS_PER_INNINGS} overs.`);
  }

  const eligibleIds = new Set(getEligibleBowlers(teamId).map((p) => p.id));
  const counts = new Map<string, number>();

  for (let i = 0; i < schedule.length; i += 1) {
    const bowlerId = schedule[i]!;
    if (!eligibleIds.has(bowlerId)) {
      throw new Error(`Player ${bowlerId} is not an eligible bowler for ${teamId}.`);
    }
    if (i > 0 && schedule[i - 1] === bowlerId) {
      throw new Error(`Bowler ${bowlerId} cannot bowl consecutive overs.`);
    }
    const nextCount = (counts.get(bowlerId) ?? 0) + 1;
    if (nextCount > MAX_OVERS_PER_BOWLER) {
      throw new Error(`Bowler ${bowlerId} exceeds maximum of ${MAX_OVERS_PER_BOWLER} overs.`);
    }
    counts.set(bowlerId, nextCount);
  }
}

export function validateTeamRoster(team: TeamConfig): void {
  if (team.players.length !== PLAYERS_PER_TEAM) {
    throw new Error(`Team ${team.id} must have exactly ${PLAYERS_PER_TEAM} players.`);
  }

  const ids = new Set<string>();
  const orders = new Set<number>();
  let keepers = 0;
  let bowlers = 0;

  for (const player of team.players) {
    if (ids.has(player.id)) {
      throw new Error(`Duplicate player ID ${player.id} in team ${team.id}.`);
    }
    ids.add(player.id);

    if (orders.has(player.battingOrder) || player.battingOrder < 1 || player.battingOrder > 11) {
      throw new Error(`Invalid batting order for ${player.id}.`);
    }
    orders.add(player.battingOrder);

    if (player.role === 'wicketkeeper') keepers += 1;
    if (player.canBowl) bowlers += 1;
  }

  if (keepers !== 1) {
    throw new Error(`Team ${team.id} must have exactly one wicketkeeper.`);
  }
  if (bowlers < MIN_BOWLERS_PER_TEAM) {
    throw new Error(`Team ${team.id} must have at least ${MIN_BOWLERS_PER_TEAM} eligible bowlers.`);
  }
}
