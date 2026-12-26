import {
  BoxGeometry,
  CircleGeometry,
  CylinderGeometry,
  MeshLambertMaterial,
  MeshBasicMaterial,
  SphereGeometry,
} from 'three';

/**
 * Shared low-poly geometries and materials reused across all 15 on-field
 * players and umpires to minimize draw-call and GPU memory overhead.
 */
export const PLAYER_GEOS = {
  head: new SphereGeometry(0.115, 14, 10),
  helmetDome: new SphereGeometry(0.125, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.58),
  visor: new BoxGeometry(0.17, 0.025, 0.08),
  grille: new BoxGeometry(0.15, 0.045, 0.014),
  hatBrim: new CylinderGeometry(0.22, 0.22, 0.02, 12),
  hatCrown: new CylinderGeometry(0.11, 0.12, 0.09, 10),
  capCrown: new SphereGeometry(0.12, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.5),
  torso: new CylinderGeometry(0.182, 0.14, 0.48, 14),
  hips: new CylinderGeometry(0.14, 0.135, 0.14, 8),
  upperArm: new CylinderGeometry(0.052, 0.044, 0.27, 7),
  forearm: new CylinderGeometry(0.044, 0.036, 0.25, 7),
  glove: new SphereGeometry(0.052, 7, 6),
  thigh: new CylinderGeometry(0.072, 0.058, 0.38, 7),
  shin: new CylinderGeometry(0.056, 0.042, 0.38, 7),
  pad: new BoxGeometry(0.125, 0.4, 0.105),
  shoe: new BoxGeometry(0.095, 0.065, 0.21),
  batHandle: new CylinderGeometry(0.015, 0.015, 0.26, 6),
  batBlade: new BoxGeometry(0.105, 0.54, 0.034),
  shadow: new CircleGeometry(0.38, 14),
  highlightRing: new CircleGeometry(0.55, 20),
} as const;

export const SKIN_TONES = [
  new MeshLambertMaterial({ color: '#d49a73' }),
  new MeshLambertMaterial({ color: '#b57b52' }),
  new MeshLambertMaterial({ color: '#8c5838' }),
  new MeshLambertMaterial({ color: '#e6b89c' }),
] as const;

export const HAIR_MATS = [
  new MeshLambertMaterial({ color: '#1a1a1d' }),
  new MeshLambertMaterial({ color: '#3b281c' }),
] as const;

export const KIT_MATS = {
  india: {
    primary: new MeshLambertMaterial({ color: '#1653c8' }),
    accent: new MeshLambertMaterial({ color: '#f97316' }),
    helmet: new MeshLambertMaterial({ color: '#0e3685' }),
  },
  australia: {
    primary: new MeshLambertMaterial({ color: '#eab308' }),
    accent: new MeshLambertMaterial({ color: '#14532d' }),
    helmet: new MeshLambertMaterial({ color: '#14532d' }),
  },
  umpire: {
    primary: new MeshLambertMaterial({ color: '#f1f5f9' }),
    accent: new MeshLambertMaterial({ color: '#0f172a' }),
    helmet: new MeshLambertMaterial({ color: '#e2e8f0' }),
  },
} as const;

export const EQUIP_MATS = {
  pad: new MeshLambertMaterial({ color: '#f8fafc' }),
  glove: new MeshLambertMaterial({ color: '#e2e8f0' }),
  shoe: new MeshLambertMaterial({ color: '#f8fafc' }),
  batWood: new MeshLambertMaterial({ color: '#d8b47c' }),
  batGrip: new MeshLambertMaterial({ color: '#1e293b' }),
  grille: new MeshLambertMaterial({ color: '#334155' }),
  shadow: new MeshBasicMaterial({ color: '#020617', transparent: true, opacity: 0.36 }),
  highlightActive: new MeshBasicMaterial({ color: '#c6fa48', transparent: true, opacity: 0.45 }),
  highlightSelected: new MeshBasicMaterial({ color: '#38bdf8', transparent: true, opacity: 0.6 }),
} as const;
