import type { PublicBall, ScorecardResponse } from '../../../types/liveMatch';
import type { StadiumLiveState } from './useStadiumLiveState';

export type FieldRole =
  | 'striker'
  | 'non_striker'
  | 'bowler'
  | 'wicketkeeper'
  | 'fielder'
  | 'umpire';

export type TeamKit = 'india' | 'australia' | 'umpire';

export interface PlayerStatsSnapshot {
  readonly kind: 'batter' | 'bowler' | 'umpire';
  readonly lines: readonly string[];
}

export interface FieldParticipant {
  readonly id: string;
  readonly name: string;
  readonly shortLabel: string;
  readonly positionLabel: string;
  readonly role: FieldRole;
  readonly kit: TeamKit;
  readonly jerseyNumber: number;
  readonly position: readonly [number, number, number];
  readonly rotationY: number;
  readonly handedness: 'right' | 'left';
  readonly isActiveHighlight: boolean;
  readonly stats: PlayerStatsSnapshot;
}

const POWERPLAY_LEGAL_BALLS = 36; // First 6 overs in T20

function resolveTeamKit(teamName: string | null | undefined): TeamKit {
  const lower = (teamName ?? '').toLowerCase();
  if (lower.includes('aus')) return 'australia';
  return 'india';
}

function jerseyNumberFromId(id: string, fallbackIndex: number): number {
  const match = /(\d+)$/.exec(id);
  if (match) {
    const n = Number(match[1]);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return fallbackIndex + 1;
}

function angleToward(fromX: number, fromZ: number, toX: number, toZ: number): number {
  return Math.atan2(toX - fromX, toZ - fromZ);
}

const POWERPLAY_FIELDER_SLOTS: ReadonlyArray<{
  readonly label: string;
  readonly x: number;
  readonly z: number;
}> = [
  { label: 'First Slip', x: -2.4, z: -12.8 },
  { label: 'Point', x: -18.0, z: -8.5 },
  { label: 'Cover', x: -16.5, z: 4.5 },
  { label: 'Mid-off', x: -7.5, z: 16.5 },
  { label: 'Mid-on', x: 7.5, z: 16.5 },
  { label: 'Square Leg', x: 18.0, z: -8.5 },
  { label: 'Short Fine Leg', x: 12.0, z: -16.5 },
  { label: 'Third Man', x: -24.0, z: -43.0 },
  { label: 'Deep Square Leg', x: 42.0, z: -14.0 },
];

const POST_POWERPLAY_FIELDER_SLOTS: ReadonlyArray<{
  readonly label: string;
  readonly x: number;
  readonly z: number;
}> = [
  { label: 'Point', x: -20.0, z: -8.0 },
  { label: 'Cover', x: -18.0, z: 5.5 },
  { label: 'Mid-off', x: -8.0, z: 17.0 },
  { label: 'Mid-on', x: 8.0, z: 17.0 },
  { label: 'Third Man', x: -26.0, z: -45.0 },
  { label: 'Deep Cover', x: -46.0, z: 12.0 },
  { label: 'Long-off', x: -18.0, z: 49.0 },
  { label: 'Long-on', x: 18.0, z: 49.0 },
  { label: 'Deep Square Leg', x: 43.0, z: -12.0 },
];

export function computeFieldParticipants(
  live: StadiumLiveState,
  scorecard: ScorecardResponse | null,
  replay?: Pick<PublicBall, "batterId" | "nonStrikerId" | "bowlerId" | "innings" | "scoreAfter" | "isLegal"> | null,
  names?: ReadonlyMap<string, string>,
): readonly FieldParticipant[] {
  const innings = scorecard?.currentInnings ?? null;
  const battingKit = resolveTeamKit(live.battingTeam);
  const bowlingKit: TeamKit = battingKit === 'india' ? 'australia' : 'india';

  const card = replay && replay.innings !== innings?.inningsNumber
    ? scorecard?.completedInnings.find(row => row.inningsNumber === replay.innings)
    : innings;
  const battingCard = card?.battingScorecard ?? [];
  const bowlingCard = card?.bowlingScorecard ?? [];
  const strikerId = replay?.batterId ?? innings?.striker?.id ?? 'BAT-1';
  const nonStrikerId = replay?.nonStrikerId ?? innings?.nonStriker?.id ?? 'BAT-2';
  const bowlerId = replay?.bowlerId ?? innings?.currentBowler?.id ?? 'BOWL-1';
  const batterName = (id: string) => names?.get(id) ?? battingCard.find(row => row.playerId === id)?.name ?? id;
  const strikerName = replay ? batterName(strikerId) : innings?.striker?.name ?? 'Striker';
  const nonStrikerName = replay ? batterName(nonStrikerId) : innings?.nonStriker?.name ?? 'Non-Striker';
  const bowlerName = replay
    ? names?.get(bowlerId) ?? bowlingCard.find(row => row.playerId === bowlerId)?.name ?? bowlerId
    : innings?.currentBowler?.name ?? 'Bowler';

  const batterStats = (id: string, roleLabel: string): PlayerStatsSnapshot => {
    const row = battingCard.find((b) => b.playerId === id);
    if (replay || !row) return { kind: 'batter', lines: [roleLabel] };
    return {
      kind: 'batter',
      lines: [
        `${row.runs} (${row.ballsFaced}) · SR ${row.strikeRate.toFixed(1)}`,
        `4s: ${row.fours} · 6s: ${row.sixes}`,
      ],
    };
  };

  const bowlerStats = (id: string, roleLabel: string): PlayerStatsSnapshot => {
    const row = bowlingCard.find((b) => b.playerId === id);
    if (replay || !row) return { kind: 'bowler', lines: [roleLabel] };
    return {
      kind: 'bowler',
      lines: [
        `${row.wickets}/${row.runsConceded} (${row.overs} ov)`,
        `Econ ${row.economy.toFixed(2)}`,
      ],
    };
  };

  const beforeDelivery = replay ? replay.scoreAfter.legalBalls - Number(replay.isLegal) : innings?.legalBalls ?? 0;
  const isPowerplay = beforeDelivery < POWERPLAY_LEGAL_BALLS;
  const fielderSlots = isPowerplay ? POWERPLAY_FIELDER_SLOTS : POST_POWERPLAY_FIELDER_SLOTS;

  // Build 10 supporting bowling-side players (1 wicketkeeper + 9 fielders)
  const bowlingSquad = bowlingCard.filter((b) => b.playerId !== bowlerId);
  const participants: FieldParticipant[] = [];

  // 1. Striker (batter's end z = -8.9)
  participants.push({
    id: strikerId,
    name: strikerName,
    shortLabel: strikerName.split(' ').slice(-1)[0] ?? strikerName,
    positionLabel: 'Striker',
    role: 'striker',
    kit: battingKit,
    jerseyNumber: jerseyNumberFromId(strikerId, 0),
    position: [-0.4, 0, -8.9],
    rotationY: 0, // facing +Z toward bowler
    handedness: 'right',
    isActiveHighlight: true,
    stats: batterStats(strikerId, 'Striker'),
  });

  // 2. Non-striker (bowler's end z = +8.8, off the pitch)
  participants.push({
    id: nonStrikerId,
    name: nonStrikerName,
    shortLabel: nonStrikerName.split(' ').slice(-1)[0] ?? nonStrikerName,
    positionLabel: 'Non-Striker',
    role: 'non_striker',
    kit: battingKit,
    jerseyNumber: jerseyNumberFromId(nonStrikerId, 1),
    position: [-1.3, 0, 8.8],
    rotationY: Math.PI, // facing -Z toward striker
    handedness: 'right',
    isActiveHighlight: false,
    stats: batterStats(nonStrikerId, 'Non-Striker'),
  });

  // 3. Bowler (z = +11.8)
  participants.push({
    id: bowlerId,
    name: bowlerName,
    shortLabel: bowlerName.split(' ').slice(-1)[0] ?? bowlerName,
    positionLabel: 'Bowler',
    role: 'bowler',
    kit: bowlingKit,
    jerseyNumber: jerseyNumberFromId(bowlerId, 10),
    position: [0.7, 0, 11.8],
    rotationY: Math.PI, // facing -Z toward striker
    handedness: 'right',
    isActiveHighlight: true,
    stats: bowlerStats(bowlerId, 'Bowler'),
  });

  // 4. Wicketkeeper (z = -12.3)
  const keeperEntry = bowlingSquad[0];
  const keeperId = keeperEntry?.playerId ?? `${bowlingKit}-wk`;
  const keeperName = keeperEntry?.name ?? 'Wicketkeeper';
  participants.push({
    id: keeperId,
    name: keeperName,
    shortLabel: keeperName.split(' ').slice(-1)[0] ?? keeperName,
    positionLabel: 'Wicketkeeper',
    role: 'wicketkeeper',
    kit: bowlingKit,
    jerseyNumber: jerseyNumberFromId(keeperId, 2),
    position: [0, 0, -12.3],
    rotationY: 0, // facing +Z toward batter/bowler
    handedness: 'right',
    isActiveHighlight: false,
    stats: { kind: 'bowler', lines: ['Wicketkeeper'] },
  });

  // 5..13. Nine fielders
  for (let i = 0; i < 9; i += 1) {
    const slot = fielderSlots[i]!;
    const squadMember = bowlingSquad[i + 1];
    const fId = squadMember?.playerId ?? `${bowlingKit}-f${i + 1}`;
    const fName = squadMember?.name ?? slot.label;
    participants.push({
      id: fId,
      name: fName,
      shortLabel: fName.split(' ').slice(-1)[0] ?? slot.label,
      positionLabel: slot.label,
      role: 'fielder',
      kit: bowlingKit,
      jerseyNumber: jerseyNumberFromId(fId, i + 3),
      position: [slot.x, 0, slot.z],
      rotationY: angleToward(slot.x, slot.z, 0, -8.9),
      handedness: 'right',
      isActiveHighlight: false,
      stats: { kind: 'bowler', lines: [slot.label] },
    });
  }

  // 14. Bowler's end umpire
  participants.push({
    id: 'umpire-bowler-end',
    name: 'Umpire (Bowler End)',
    shortLabel: 'Umpire',
    positionLabel: "Bowler's End Umpire",
    role: 'umpire',
    kit: 'umpire',
    jerseyNumber: 0,
    position: [-0.35, 0, 11.1],
    rotationY: Math.PI,
    handedness: 'right',
    isActiveHighlight: false,
    stats: { kind: 'umpire', lines: ["Bowler's End Umpire"] },
  });

  // 15. Square-leg umpire
  participants.push({
    id: 'umpire-square-leg',
    name: 'Umpire (Square Leg)',
    shortLabel: 'Umpire',
    positionLabel: 'Square-Leg Umpire',
    role: 'umpire',
    kit: 'umpire',
    jerseyNumber: 0,
    position: [22.0, 0, -8.9],
    rotationY: -Math.PI / 2,
    handedness: 'right',
    isActiveHighlight: false,
    stats: { kind: 'umpire', lines: ['Square-Leg Umpire'] },
  });

  return participants;
}
