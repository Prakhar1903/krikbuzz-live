export const PRESET_CAMERAS = {
  broadcast: { label: 'Broadcast', position: [8, 10, 33], focus: 4 },
  aerial: { label: 'Aerial', position: [0, 142, 40], focus: 0 },
  bowler_end: { label: 'Bowler end', position: [2, 4.5, 21], focus: 3.6 },
  batter_end: { label: 'Batter end', position: [-2, 3.7, -20], focus: 2.7 },
} as const;
export type PresetId = keyof typeof PRESET_CAMERAS;
export type CameraCommand = { preset: PresetId; action: 'preset' | 'in' | 'out' };
