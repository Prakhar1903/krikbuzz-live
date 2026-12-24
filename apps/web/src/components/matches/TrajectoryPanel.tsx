import {
  Component,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  type ReactNode,
} from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Gauge,
  ListFilter,
  Pause,
  Play,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { AnalyticsPicker } from './AnalyticsPicker';
import type { CycleWagonHistoryState } from '../../hooks/useCycleWagonHistory';
import type { PublicBall } from '../../types/liveMatch';
import { getDeliveryMarker } from '../../utils/deliveryFormat';
import {
  formatPitchLateralOffset,
  getPitchLengthLabel,
  getValidSpeedKmh,
  isEligiblePitchDelivery,
} from '../../utils/pitchMap';
import {
  bounceOffset,
  buildTrajectory,
  clampCamera,
  CRICKET_PITCH_LENGTH_METRES,
  CRICKET_PITCH_WIDTH_METRES,
  DEFAULT_TRAJECTORY_CAMERA,
  observeLiveTrajectorySequence,
  projectTrajectoryPoint,
  projectWorldPoint,
  shouldAutoPlayTrajectory,
  type CameraState,
  type LiveTrajectoryCursor,
  type ScreenPoint,
  type TrajectoryGeometry,
  type WorldPoint,
} from '../../utils/trajectory';
import {
  createNativePlayback,
  createTrajectoryPlayback,
  type TrajectoryPlaybackController,
  type TrajectoryPlaybackStatus,
} from '../../utils/trajectoryPlayback';

const SCENE_WIDTH = 760;
const SCENE_HEIGHT = 420;
const EMPTY_CURSOR: LiveTrajectoryCursor = {
  cycleId: null,
  seq: null,
  initialized: false,
};

function playerName(playerNamesById: ReadonlyMap<string, string>, playerId: string): string {
  return playerNamesById.get(playerId) ?? playerId;
}

function getDeliveryDescription(
  ball: PublicBall | null,
  playerNamesById: ReadonlyMap<string, string>,
): string {
  if (!ball) return 'No delivery is available in this cycle yet.';
  const marker = getDeliveryMarker(ball);
  const bowler = playerName(playerNamesById, ball.bowlerId);
  const batter = playerName(playerNamesById, ball.batterId);
  const tracking = ball.tracking;
  const landing =
    tracking && isEligiblePitchDelivery(ball)
      ? `${tracking.pitchY.toFixed(2)} metres from the batter stumps, ${formatPitchLateralOffset(tracking.pitchX)}`
      : 'landing coordinates unavailable';
  const speed = getValidSpeedKmh(tracking);
  const length =
    tracking && isEligiblePitchDelivery(ball)
      ? getPitchLengthLabel(tracking.length)
      : 'unavailable';
  const speedDescription =
    speed === null ? 'speed unavailable' : `${speed.toFixed(1)} kilometres per hour`;
  return `${ball.label}, sequence ${ball.seq}. ${bowler} to ${batter}. ${speedDescription}. ${length} length. Landing ${landing}. Verified result: ${marker.ariaLabel}. Score ${ball.scoreAfter.runs} for ${ball.scoreAfter.wickets} after ${ball.scoreAfter.overs}.`;
}

function mergeDeliveries(
  historyBalls: readonly PublicBall[],
  liveDeliveries: readonly PublicBall[],
  cycleId: string | null,
): PublicBall[] {
  const bySeq = new Map<number, PublicBall>();
  for (const ball of historyBalls) {
    if (ball.cycleId === cycleId) bySeq.set(ball.seq, ball);
  }
  for (const ball of liveDeliveries) {
    if (ball.cycleId === cycleId) bySeq.set(ball.seq, ball);
  }
  return [...bySeq.values()].sort((a, b) => a.seq - b.seq);
}

// Include the precise bounce between regular samples. SVG transforms
// use viewBox units, so resizing does not require a new animation.
function ballTransforms(geometry: TrajectoryGeometry, camera: CameraState): Keyframe[] {
  const project = (progress: number) =>
    projectWorldPoint(projectTrajectoryPoint(geometry, progress), camera, SCENE_WIDTH, SCENE_HEIGHT);
  const start = project(0);
  if (!start) return [];
  const offsets = new Set(Array.from({ length: 51 }, (_, i) => i / 50));
  offsets.add(bounceOffset(geometry));
  return [...offsets].sort((a, b) => a - b).map((offset) => {
    const point = project(offset) ?? start;
    return { offset, transform: `translate(${point.x - start.x}px, ${point.y - start.y}px)` };
  });
}

function makePolyline(points: readonly WorldPoint[], camera: CameraState): string | null {
  const projected = points.map((point) =>
    projectWorldPoint(point, camera, SCENE_WIDTH, SCENE_HEIGHT),
  );
  if (projected.some((point) => point === null)) return null;
  const validPoints = projected.filter((point): point is ScreenPoint => point !== null);
  if (validPoints.length !== projected.length) return null;
  return validPoints
    .map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x.toFixed(2)},${point.y.toFixed(2)}`)
    .join(' ');
}

function makePolygon(points: readonly WorldPoint[], camera: CameraState): string | null {
  const path = makePolyline([...points, points[0]!], camera);
  return path ? `${path} Z` : null;
}

function projectLine(
  start: WorldPoint,
  end: WorldPoint,
  camera: CameraState,
): { readonly start: ScreenPoint; readonly end: ScreenPoint } | null {
  const projectedStart = projectWorldPoint(start, camera, SCENE_WIDTH, SCENE_HEIGHT);
  const projectedEnd = projectWorldPoint(end, camera, SCENE_WIDTH, SCENE_HEIGHT);
  if (!projectedStart || !projectedEnd) return null;
  return { start: projectedStart, end: projectedEnd };
}

function makeEllipse(
  center: WorldPoint,
  radiusX: number,
  radiusY: number,
  camera: CameraState,
): string | null {
  const points = Array.from({ length: 25 }, (_, index) => {
    const angle = (index / 24) * Math.PI * 2;
    return {
      x: center.x + Math.cos(angle) * radiusX,
      y: center.y + Math.sin(angle) * radiusY,
      z: center.z,
    };
  });
  return makePolyline(points, camera);
}

function projectTrajectory(geometry: TrajectoryGeometry, camera: CameraState) {
  const pitch = makePolygon(
    [
      { x: -CRICKET_PITCH_WIDTH_METRES / 2, y: 0, z: 0.01 },
      { x: CRICKET_PITCH_WIDTH_METRES / 2, y: 0, z: 0.01 },
      { x: CRICKET_PITCH_WIDTH_METRES / 2, y: CRICKET_PITCH_LENGTH_METRES, z: 0.01 },
      { x: -CRICKET_PITCH_WIDTH_METRES / 2, y: CRICKET_PITCH_LENGTH_METRES, z: 0.01 },
    ],
    camera,
  );
  const apron = makePolygon(
    [
      { x: -9, y: -3, z: -0.03 },
      { x: 9, y: -3, z: -0.03 },
      { x: 9, y: 29, z: -0.03 },
      { x: -9, y: 29, z: -0.03 },
    ],
    camera,
  );
  const flight = makePolyline(geometry.flight, camera);
  const postBounce = makePolyline(geometry.postBounce, camera);
  const landing = projectWorldPoint(geometry.landing, camera, SCENE_WIDTH, SCENE_HEIGHT);
  const shadow = makeEllipse({ ...geometry.landing, z: 0.025 }, 0.42, 0.24, camera);
  const ring = makeEllipse({ ...geometry.landing, z: 0.04 }, 0.36, 0.25, camera);
  const creaseLines = [0, CRICKET_PITCH_LENGTH_METRES]
    .map((y) => projectLine({ x: -1.52, y, z: 0.035 }, { x: 1.52, y, z: 0.035 }, camera))
    .filter((line): line is NonNullable<typeof line> => line !== null);
  const stumps = [0, CRICKET_PITCH_LENGTH_METRES].flatMap((y) =>
    [-0.12, 0, 0.12]
      .map((x) => projectLine({ x, y, z: 0.04 }, { x, y, z: 0.76 }, camera))
      .filter((line): line is NonNullable<typeof line> => line !== null),
  );

  if (!pitch || !apron || !flight || !postBounce || !landing || !shadow || !ring) return null;
  return { pitch, apron, flight, postBounce, landing, shadow, ring, creaseLines, stumps };
}

function TrajectoryScene({
  ball,
  geometry,
  camera,
  ballMarkerRef,
  onKeyDown,
  onPointerDown,
  onPointerMove,
  onPointerUp,
}: {
  readonly ball: PublicBall;
  readonly geometry: TrajectoryGeometry;
  readonly camera: CameraState;
  readonly ballMarkerRef: React.RefObject<SVGCircleElement | null>;
  readonly onKeyDown: (event: KeyboardEvent<SVGSVGElement>) => void;
  readonly onPointerDown: (event: ReactPointerEvent<SVGSVGElement>) => void;
  readonly onPointerMove: (event: ReactPointerEvent<SVGSVGElement>) => void;
  readonly onPointerUp: (event: ReactPointerEvent<SVGSVGElement>) => void;
}) {
  const ids = useId();
  const scene = useMemo(() => projectTrajectory(geometry, camera), [camera, geometry]);
  const start = projectWorldPoint(geometry.release, camera, SCENE_WIDTH, SCENE_HEIGHT);
  if (!scene || !start) throw new Error('Trajectory projection is outside the camera view.');

  return (
    <svg
      viewBox={`0 0 ${SCENE_WIDTH} ${SCENE_HEIGHT}`}
      role="img"
      aria-labelledby={`${ids}-title ${ids}-description`}
      tabIndex={0}
      aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown + -"
      className="block h-auto w-full touch-pan-y rounded-[18px] outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)]"
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      style={{ touchAction: 'pan-y' }}
    >
      <title id={`${ids}-title`}>Simulated delivery trajectory for over {ball.label}</title>
      <desc id={`${ids}-description`}>
        Perspective view from the batter’s end. The verified landing is shown at{' '}
        {ball.tracking?.pitchY.toFixed(2)} metres from the batter stumps and{' '}
        {formatPitchLateralOffset(ball.tracking?.pitchX ?? 0)}. Release height and flight curve are
        illustrative, not measured.
      </desc>
      <defs>
        <linearGradient id={`${ids}-sky`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#0d1a31" />
          <stop offset="58%" stopColor="#142c3c" />
          <stop offset="100%" stopColor="#183a3b" />
        </linearGradient>
        <linearGradient id={`${ids}-turf`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#1f604e" />
          <stop offset="100%" stopColor="#153d37" />
        </linearGradient>
        <linearGradient id={`${ids}-pitch`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#9b754e" />
          <stop offset="48%" stopColor="#c39b66" />
          <stop offset="100%" stopColor="#a78356" />
        </linearGradient>
        <radialGradient id={`${ids}-light`}>
          <stop offset="0%" stopColor="#e9f4d0" stopOpacity="0.32" />
          <stop offset="100%" stopColor="#e9f4d0" stopOpacity="0" />
        </radialGradient>
        <filter id={`${ids}-shadow`} x="-100%" y="-100%" width="300%" height="300%">
          <feGaussianBlur stdDeviation="3" />
        </filter>
        <filter id={`${ids}-ball-glow`} x="-100%" y="-100%" width="300%" height="300%">
          <feGaussianBlur stdDeviation="3.5" />
        </filter>
      </defs>
      <rect width={SCENE_WIDTH} height={SCENE_HEIGHT} fill={`url(#${ids}-sky)`} />
      <circle cx="92" cy="12" r="118" fill={`url(#${ids}-light)`} />
      <circle cx="668" cy="18" r="124" fill={`url(#${ids}-light)`} />
      <path d="M0 173 C160 143 242 160 382 151 C520 142 643 157 760 134 V420 H0 Z" fill="#112735" />
      <path d={scene.apron} fill={`url(#${ids}-turf)`} stroke="#5aa47a" strokeOpacity="0.28" />
      <path
        d={scene.pitch}
        fill={`url(#${ids}-pitch)`}
        stroke="#e0c393"
        strokeOpacity="0.84"
        strokeWidth="1.5"
      />
      <path
        d={
          makePolyline(
            [
              { x: 0, y: 0, z: 0.025 },
              { x: 0, y: CRICKET_PITCH_LENGTH_METRES, z: 0.025 },
            ],
            camera,
          ) ?? ''
        }
        fill="none"
        stroke="#f8e6bf"
        strokeOpacity="0.21"
        strokeDasharray="3 7"
        strokeWidth="1"
      />
      {scene.creaseLines.map((line, index) => (
        <line
          key={`crease-${index}`}
          x1={line.start.x}
          y1={line.start.y}
          x2={line.end.x}
          y2={line.end.y}
          stroke="#fff1d2"
          strokeWidth="2"
          strokeLinecap="round"
        />
      ))}
      {scene.stumps.map((line, index) => (
        <line
          key={`stump-${index}`}
          x1={line.start.x}
          y1={line.start.y}
          x2={line.end.x}
          y2={line.end.y}
          stroke="#f8f2e3"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
      ))}
      <path
        d={scene.shadow}
        fill="none"
        stroke="#04131b"
        strokeOpacity="0.55"
        strokeWidth="12"
        filter={`url(#${ids}-shadow)`}
      />
      <path
        d={scene.flight}
        fill="none"
        stroke="#58d5e8"
        strokeOpacity="0.28"
        strokeWidth="7"
        strokeLinecap="round"
        filter={`url(#${ids}-shadow)`}
      />
      <path
        d={scene.flight}
        fill="none"
        stroke="#d8fbff"
        strokeOpacity="0.96"
        strokeWidth="2.2"
        strokeDasharray="1 1"
        strokeLinecap="round"
      />
      <path
        d={scene.postBounce}
        fill="none"
        stroke="#c6f36b"
        strokeOpacity="0.95"
        strokeWidth="4"
        strokeLinecap="round"
      />
      <path d={scene.ring} fill="none" stroke="#c6f36b" strokeWidth="2.2" strokeDasharray="3 2" />
      <circle cx={scene.landing.x} cy={scene.landing.y} r="3.5" fill="#c6f36b" />
      <circle
        cx={start.x}
        cy={start.y}
        r="10"
        fill="#f3f4e3"
        fillOpacity="0.52"
        filter={`url(#${ids}-ball-glow)`}
      />
      <circle
        ref={ballMarkerRef}
        cx={start.x}
        cy={start.y}
        r="8"
        fill="#ff644d"
        stroke="#e2ece1"
        strokeWidth="1.6"
      />
      <g transform="translate(22 24)">
        <rect
          width="146"
          height="27"
          rx="13.5"
          fill="#071624"
          fillOpacity="0.72"
          stroke="#8eb8a2"
          strokeOpacity="0.5"
        />
        <circle cx="13" cy="13.5" r="3" fill="#c6f36b" />
        <text x="23" y="18" fill="#eef5ec" fontSize="11" fontWeight="700" letterSpacing="0.7">
          SIMULATED TRACKING
        </text>
      </g>
      <text
        x={SCENE_WIDTH / 2}
        y={SCENE_HEIGHT - 16}
        textAnchor="middle"
        fill="#e1eadf"
        fontSize="10"
        opacity="0.8"
      >
        Leg side ← · batter&apos;s stumps · → Off side
      </text>
    </svg>
  );
}

function TrajectoryFallback({
  ball,
  playerNamesById,
  reason,
}: {
  readonly ball: PublicBall | null;
  readonly playerNamesById: ReadonlyMap<string, string>;
  readonly reason: string;
}) {
  const geometry = ball ? buildTrajectory(ball) : null;
  const tracking = geometry ? ball?.tracking : null;
  const hasCoordinates = geometry !== null && tracking !== null;
  const batterStumpsX = 180;
  const pitchTop = 13;
  const pitchBottom = 188;
  const pitchWidth = 34;
  const landingX = hasCoordinates
    ? batterStumpsX + (tracking!.pitchX / (CRICKET_PITCH_WIDTH_METRES / 2)) * (pitchWidth / 2)
    : null;
  const landingY = hasCoordinates
    ? pitchBottom - (tracking!.pitchY / CRICKET_PITCH_LENGTH_METRES) * (pitchBottom - pitchTop)
    : null;
  const sidePath =
    geometry?.flight
      .map((point, index) => {
        const x = 20 + (point.y / CRICKET_PITCH_LENGTH_METRES) * 320;
        const y = 136 - point.z * 40;
        return `${index === 0 ? 'M' : 'L'}${x.toFixed(2)},${y.toFixed(2)}`;
      })
      .join(' ') ?? '';
  const postPath =
    geometry?.postBounce
      .map((point, index) => {
        const x = 20 + (point.y / CRICKET_PITCH_LENGTH_METRES) * 320;
        const y = 136 - point.z * 40;
        return `${index === 0 ? 'M' : 'L'}${x.toFixed(2)},${y.toFixed(2)}`;
      })
      .join(' ') ?? '';

  return (
    <div
      className="space-y-3 rounded-[18px] border border-[var(--border)] bg-[#0d1b2d] p-3 sm:p-4"
      role="group"
      aria-label="Static two-dimensional delivery view"
    >
      <div className="rounded-xl border border-amber-300/25 bg-amber-200/5 px-3 py-2 text-xs text-amber-100">
        {reason}
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <figure className="rounded-xl border border-white/10 bg-[#102338] p-2.5">
          <figcaption className="mb-2 flex items-center justify-between text-[11px] font-semibold text-slate-100">
            <span>Top-down · actual pitch dimensions</span>
            <span className="text-[10px] font-medium text-slate-400">leg ← · → off</span>
          </figcaption>
          <svg viewBox="0 0 360 202" role="img" aria-label="Top-down cricket pitch diagram">
            <rect width="360" height="202" rx="8" fill="#143d37" />
            <rect
              x={batterStumpsX - pitchWidth / 2}
              y={pitchTop}
              width={pitchWidth}
              height={pitchBottom - pitchTop}
              rx="3"
              fill="#aa8358"
              stroke="#dfc092"
            />
            <line
              x1={batterStumpsX - 18}
              y1={pitchTop}
              x2={batterStumpsX + 18}
              y2={pitchTop}
              stroke="#fff1d2"
              strokeWidth="2"
            />
            <line
              x1={batterStumpsX - 18}
              y1={pitchBottom}
              x2={batterStumpsX + 18}
              y2={pitchBottom}
              stroke="#fff1d2"
              strokeWidth="2"
            />
            {[pitchTop, pitchBottom].map((y) =>
              [-4, 0, 4].map((x) => (
                <line
                  key={`${y}-${x}`}
                  x1={batterStumpsX + x}
                  y1={y - 4}
                  x2={batterStumpsX + x}
                  y2={y + 4}
                  stroke="#f8f2e3"
                  strokeWidth="1.8"
                />
              )),
            )}
            {hasCoordinates && landingX !== null && landingY !== null && (
              <>
                <line
                  x1={batterStumpsX}
                  y1={pitchTop}
                  x2={landingX}
                  y2={landingY}
                  stroke="#edf0dc"
                  strokeOpacity="0.75"
                  strokeWidth="1.6"
                />
                <circle
                  cx={landingX}
                  cy={landingY}
                  r="5"
                  fill="#c6f36b"
                  stroke="#f3ffd5"
                  strokeWidth="1.5"
                />
              </>
            )}
            <text x="198" y="200" fill="#dae8dc" fontSize="9">
              Batter&apos;s stumps · 0 m
            </text>
            <text x="190" y="11" fill="#dae8dc" fontSize="9">
              Bowler&apos;s stumps · 20.12 m
            </text>
          </svg>
        </figure>

        <figure className="rounded-xl border border-white/10 bg-[#102338] p-2.5">
          <figcaption className="mb-2 text-[11px] font-semibold text-slate-100">
            Side elevation · illustrative flight profile
          </figcaption>
          <svg
            viewBox="0 0 360 160"
            role="img"
            aria-label="Side elevation of the delivery trajectory"
          >
            <rect width="360" height="160" rx="8" fill="#112b36" />
            <line x1="20" y1="136" x2="340" y2="136" stroke="#c2d2bd" strokeWidth="2" />
            <line x1="20" y1="128" x2="20" y2="144" stroke="#fff1d2" strokeWidth="3" />
            <line x1="340" y1="128" x2="340" y2="144" stroke="#fff1d2" strokeWidth="3" />
            {geometry && (
              <>
                <path
                  d={sidePath}
                  fill="none"
                  stroke="#edf0dc"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
                <path
                  d={postPath}
                  fill="none"
                  stroke="#c6f36b"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                />
                <circle
                  cx={20 + (geometry.landing.y / CRICKET_PITCH_LENGTH_METRES) * 320}
                  cy="136"
                  r="4"
                  fill="#c6f36b"
                />
              </>
            )}
            <text x="20" y="154" fill="#dae8dc" fontSize="9">
              Batter
            </text>
            <text x="340" y="154" textAnchor="end" fill="#dae8dc" fontSize="9">
              Bowler
            </text>
            {!geometry && (
              <text x="180" y="76" textAnchor="middle" fill="#d0d8dd" fontSize="10">
                No landing point plotted
              </text>
            )}
          </svg>
        </figure>
      </div>
      <p className="text-xs leading-relaxed text-slate-300">
        {ball
          ? getDeliveryDescription(ball, playerNamesById)
          : 'No delivery is available in this cycle yet. No landing coordinates have been fabricated.'}
        {hasCoordinates
          ? ' The marker uses the exact stored landing; release height and path shape are illustrative.'
          : ' The stored landing coordinates are missing or outside the verified pitch-map domain, so no landing marker is plotted.'}
      </p>
    </div>
  );
}

interface BoundaryProps {
  readonly children: ReactNode;
  readonly fallback: ReactNode;
}

interface BoundaryState {
  readonly failed: boolean;
}

class TrajectorySceneBoundary extends Component<BoundaryProps, BoundaryState> {
  override state: BoundaryState = { failed: false };

  static getDerivedStateFromError(): BoundaryState {
    return { failed: true };
  }

  override render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReduced(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return reduced;
}

function usePanelVisibility(panelRef: RefObject<HTMLDivElement | null>): boolean {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const element = panelRef.current;
    if (!element) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => {
      setVisible(entry?.isIntersecting ?? false);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [panelRef]);
  return visible;
}

export interface TrajectoryPanelProps {
  readonly cycleId: string;
  readonly history: CycleWagonHistoryState;
  readonly liveDeliveries: readonly PublicBall[];
  readonly lastAnimatedSeq: number | null;
  readonly playerNamesById: ReadonlyMap<string, string>;
}

export function TrajectoryPanel({
  cycleId,
  history,
  liveDeliveries,
  lastAnimatedSeq,
  playerNamesById,
}: TrajectoryPanelProps) {
  const reducedMotion = useReducedMotion();
  const panelRef = useRef<HTMLDivElement>(null);
  const ballMarkerRef = useRef<SVGCircleElement>(null);
  const cursorRef = useRef(EMPTY_CURSOR);
  const nativeMotion = useRef<Animation | null>(null);
  const animatorRef = useRef<TrajectoryPlaybackController | null>(null);
  const sceneRef = useRef<{
    readonly geometry: TrajectoryGeometry | null;
    readonly camera: CameraState;
  }>({ geometry: null, camera: DEFAULT_TRAJECTORY_CAMERA });
  const [camera, setCamera] = useState(DEFAULT_TRAJECTORY_CAMERA);
  const [followLatest, setFollowLatest] = useState(true);
  const [selectedSeq, setSelectedSeq] = useState<number | null>(null);
  const [playbackStatus, setPlaybackStatus] = useState<TrajectoryPlaybackStatus>('idle');
  const [staticView, setStaticView] = useState(false);
  const [motionAvailable, setMotionAvailable] = useState(true);
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{
    readonly pointerId: number;
    readonly x: number;
    readonly y: number;
    readonly camera: CameraState;
    moved: boolean;
  } | null>(null);
  const isVisible = usePanelVisibility(panelRef);
  const titleId = useId();

  const deliveries = useMemo(
    () => mergeDeliveries(history.balls, liveDeliveries, cycleId),
    [cycleId, history.balls, liveDeliveries],
  );
  const latestBall = deliveries.at(-1) ?? null;
  const selectedBall = followLatest
    ? latestBall
    : (deliveries.find((ball) => ball.seq === selectedSeq) ?? null);
  const geometry = useMemo(
    () => (selectedBall ? buildTrajectory(selectedBall) : null),
    [selectedBall],
  );
  const description = getDeliveryDescription(selectedBall, playerNamesById);
  const options = useMemo(
    () =>
      deliveries.length === 0
        ? [{ id: '', label: 'No deliveries', detail: '0' }]
        : deliveries
            .slice()
            .reverse()
            .map((ball) => {
              const marker = getDeliveryMarker(ball);
              const bowler = playerName(playerNamesById, ball.bowlerId);
              const batter = playerName(playerNamesById, ball.batterId);
              return {
                id: String(ball.seq),
                label: `${ball.label} · ${marker.symbol}`,
                detail: `Seq ${ball.seq}`,
                accessibleLabel: `${marker.ariaLabel}. ${bowler} to ${batter}.`,
                badge: marker.symbol.slice(0, 2),
              };
            }),
    [deliveries, playerNamesById],
  );
  const selectedIndex = selectedBall
    ? deliveries.findIndex((ball) => ball.seq === selectedBall.seq)
    : -1;

  const renderProgress = useCallback((progress: number) => {
    const { geometry: currentGeometry, camera: currentCamera } = sceneRef.current;
    const marker = ballMarkerRef.current;
    if (!currentGeometry || !marker) return;
    const point = projectWorldPoint(
      projectTrajectoryPoint(currentGeometry, progress),
      currentCamera,
      SCENE_WIDTH,
      SCENE_HEIGHT,
    );
    if (!point) {
      marker.setAttribute('visibility', 'hidden');
      return;
    }
    marker.setAttribute('visibility', 'visible');
    marker.setAttribute('cx', point.x.toFixed(2));
    marker.setAttribute('cy', point.y.toFixed(2));
  }, []);

  useEffect(() => {
    sceneRef.current = { geometry, camera };
    const animation = nativeMotion.current;
    if (animation && geometry && animation.effect instanceof KeyframeEffect) {
      // Keep the timeline intact while orbiting, including when paused.
      animation.effect.setKeyframes(ballTransforms(geometry, camera));
    } else {
      renderProgress(animatorRef.current?.getProgress() ?? 0);
    }
  }, [geometry, camera, staticView, renderProgress]);

  useEffect(() => {
    const marker = ballMarkerRef.current;
    const scene = sceneRef.current;
    if (marker?.animate && scene.geometry && !reducedMotion && !staticView) {
      const animation = marker.animate(ballTransforms(scene.geometry, scene.camera), {
        duration: 1700, fill: 'forwards', easing: 'linear',
      });
      animation.cancel();
      nativeMotion.current = animation;
      const controller = createNativePlayback(animation, setPlaybackStatus);
      animatorRef.current = controller;
      return () => {
        controller.dispose();
        nativeMotion.current = null;
        animatorRef.current = null;
      };
    }
    if (typeof window.requestAnimationFrame !== 'function') {
      setMotionAvailable(false);
      setStaticView(true);
      return;
    }
    const controller = createTrajectoryPlayback({
      driver: {
        request: (callback) => window.requestAnimationFrame(callback),
        cancel: (handle) => window.cancelAnimationFrame(handle),
      },
      onProgress: renderProgress,
      onStatus: setPlaybackStatus,
      onSlowFrames: () => {
        setMotionAvailable(false);
        setStaticView(true);
      },
    });
    animatorRef.current = controller;
    return () => {
      controller.dispose();
      if (animatorRef.current === controller) animatorRef.current = null;
    };
  }, [renderProgress, selectedBall?.seq, reducedMotion, staticView]);

  useEffect(() => {
    animatorRef.current?.reset();
    renderProgress(0);
  }, [renderProgress, selectedBall?.seq]);

  useEffect(() => {
    if (document.visibilityState === 'hidden' || !isVisible || reducedMotion || staticView) {
      animatorRef.current?.pause();
    }
  }, [isVisible, reducedMotion, staticView]);

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') animatorRef.current?.pause();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, []);

  useEffect(() => {
    const observation = observeLiveTrajectorySequence(cursorRef.current, cycleId, lastAnimatedSeq);
    cursorRef.current = observation.cursor;
    if (!observation.isNew || lastAnimatedSeq === null) return;
    const liveBall = deliveries.find((ball) => ball.seq === lastAnimatedSeq);
    if (!liveBall) return;
    const liveGeometry = buildTrajectory(liveBall);
    if (
      !shouldAutoPlayTrajectory({
        isFollowing: followLatest,
        isVisible,
        pageVisible: document.visibilityState !== 'hidden',
        reducedMotion,
        staticView,
        motionAvailable,
        hasGeometry: liveGeometry !== null,
      })
    )
      return;
    setSelectedSeq(lastAnimatedSeq);
    setFollowLatest(true);
    animatorRef.current?.start();
  }, [
    cycleId,
    deliveries,
    followLatest,
    isVisible,
    lastAnimatedSeq,
    motionAvailable,
    reducedMotion,
    staticView,
  ]);

  const chooseDelivery = useCallback((seq: number) => {
    animatorRef.current?.reset();
    if (seq === 0) {
      setSelectedSeq(null);
      setFollowLatest(true);
      return;
    }
    setFollowLatest(false);
    setSelectedSeq(seq);
  }, []);

  const moveDelivery = useCallback(
    (direction: -1 | 1) => {
      const next = deliveries[selectedIndex + direction];
      if (next) chooseDelivery(next.seq);
    },
    [chooseDelivery, deliveries, selectedIndex],
  );

  const replay = useCallback((rate: 1 | 0.5) => {
    if (!geometry || !selectedBall) return;
    setFollowLatest(false);
    setSelectedSeq(selectedBall.seq);
    if (reducedMotion || !motionAvailable || staticView) {
      renderProgress(1);
      setPlaybackStatus('complete');
      return;
    }
    animatorRef.current?.start(rate);
  }, [geometry, selectedBall, motionAvailable, reducedMotion, renderProgress, staticView]);

  const handleCamera = useCallback((update: (current: CameraState) => CameraState) => {
    setCamera((current) => clampCamera(update(current)));
  }, []);

  const onSvgKeyDown = useCallback(
    (event: KeyboardEvent<SVGSVGElement>) => {
      const step = 0.08;
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        handleCamera((current) => ({ ...current, azimuth: current.azimuth - step }));
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        handleCamera((current) => ({ ...current, azimuth: current.azimuth + step }));
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        handleCamera((current) => ({ ...current, elevation: current.elevation + 0.05 }));
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        handleCamera((current) => ({ ...current, elevation: current.elevation - 0.05 }));
      } else if (event.key === '+' || event.key === '=') {
        event.preventDefault();
        handleCamera((current) => ({ ...current, zoom: current.zoom + 0.05 }));
      } else if (event.key === '-') {
        event.preventDefault();
        handleCamera((current) => ({ ...current, zoom: current.zoom - 0.05 }));
      }
    },
    [handleCamera],
  );

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<SVGSVGElement>) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      dragRef.current = {
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        camera,
        moved: false,
      };
    },
    [camera],
  );

  const onPointerMove = useCallback((event: ReactPointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const deltaX = event.clientX - drag.x;
    const deltaY = event.clientY - drag.y;
    if (!drag.moved && Math.abs(deltaX) < 4 && Math.abs(deltaY) < 4) return;
    if (!drag.moved && Math.abs(deltaY) > Math.abs(deltaX)) {
      dragRef.current = null;
      return;
    }
    if (!drag.moved) {
      drag.moved = true;
      setDragging(true);
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    setCamera(
      clampCamera({
        azimuth: drag.camera.azimuth + deltaX * 0.006,
        elevation: drag.camera.elevation + deltaY * 0.003,
        zoom: drag.camera.zoom,
      }),
    );
  }, []);

  const onPointerUp = useCallback((event: ReactPointerEvent<SVGSVGElement>) => {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    if (dragRef.current.moved && event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    dragRef.current = null;
    setDragging(false);
  }, []);

  const playerActionsDisabled = !selectedBall || !geometry;
  const selectedPickerValue = followLatest
    ? String(latestBall?.seq ?? '')
    : String(selectedSeq ?? '');
  const fallbackReason = !selectedBall
    ? 'No delivery is available yet. The static diagram contains no landing marker.'
    : !geometry
      ? 'Verified landing tracking is unavailable for this delivery. No coordinates are estimated.'
      : reducedMotion
        ? 'Reduced motion is enabled. Replay requires an explicit action and displays the selected path without animation.'
        : !motionAvailable
          ? 'Motion is paused because this device is not sustaining animation. The static side and top diagrams remain available.'
          : 'Static side and top views show the stored landing without camera animation.';

  return (
    <section
      ref={panelRef}
      aria-labelledby={titleId}
      className="space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 sm:space-y-4 sm:p-4"
    >
      <header className="flex items-center justify-between gap-2">
        <h3 id={titleId} className="font-display text-xl font-bold text-[var(--text-primary)]">
          Delivery trajectory
        </h3>
        <span className="rounded-full bg-[var(--primary-soft)] px-3 py-1 text-xs font-bold tabular-nums text-[var(--primary)]">
          {followLatest ? 'Latest' : 'Pinned'} · {selectedBall?.label ?? '—'}
        </span>
      </header>

      <div className="overflow-hidden rounded-[20px] border border-[#344c59] bg-[#0d1b2d] p-1.5 sm:p-2">
        {geometry && !staticView ? (
          <TrajectorySceneBoundary
            key={`${cycleId}:${selectedBall?.seq ?? 'none'}`}
            fallback={
              <TrajectoryFallback
                ball={selectedBall}
                playerNamesById={playerNamesById}
                reason="The perspective renderer encountered an error. Showing a static 2D diagram instead."
              />
            }
          >
            <TrajectoryScene
              ball={selectedBall!}
              geometry={geometry}
              camera={camera}
              ballMarkerRef={ballMarkerRef}
              onKeyDown={onSvgKeyDown}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
            />
          </TrajectorySceneBoundary>
        ) : (
          <TrajectoryFallback
            ball={selectedBall}
            playerNamesById={playerNamesById}
            reason={fallbackReason}
          />
        )}
      </div>

      <p className="sr-only" aria-live="polite">
        {description}
      </p>
      {reducedMotion && (
        <p role="status" className="text-xs text-[var(--text-secondary)]">
          Reduced motion is on. New deliveries will not auto-play; choose Replay for a static path
          update.
        </p>
      )}
      <div className="flex items-center justify-between gap-2 text-xs font-semibold text-[var(--text-secondary)]">
        <span className="truncate">{selectedBall && getDeliveryMarker(selectedBall).ariaLabel}</span>
        <span className="shrink-0 text-[var(--primary)]">
          {staticView ? 'Static view' : playbackStatus === 'playing' ? 'In flight' :
            playbackStatus === 'paused' ? 'Paused' : playbackStatus === 'complete' ? 'Complete' : 'Ready'}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 sm:max-w-[600px] sm:gap-2">
        <button
          type="button"
          disabled={playerActionsDisabled}
          onClick={() => replay(1)}
          className="flex min-h-11 min-w-0 items-center justify-center gap-1 rounded-xl border border-transparent bg-[#c5f64a] px-1.5 text-[11px] font-bold text-[#102033] hover:bg-[#d6ff77] disabled:opacity-45 sm:gap-2 sm:px-3 sm:text-xs"
        >
          <Play size={14} aria-hidden="true" />
          <span className="truncate">Replay</span>
        </button>
        <button
          type="button"
          disabled={playerActionsDisabled || reducedMotion || staticView || !motionAvailable}
          onClick={() => replay(0.5)}
          className="min-h-11 rounded-xl border border-[var(--primary)] bg-[var(--primary-soft)] text-xs font-bold text-[var(--primary)] disabled:opacity-45"
        >
          Slow replay · 0.5×
        </button>
        <button
          type="button"
          disabled={
            playerActionsDisabled ||
            reducedMotion ||
            !motionAvailable ||
            staticView ||
            (playbackStatus !== 'playing' && playbackStatus !== 'paused')
          }
          onClick={() => {
            if (playbackStatus === 'playing' && selectedBall) {
              setSelectedSeq(selectedBall.seq);
              setFollowLatest(false);
              animatorRef.current?.pause();
            } else {
              animatorRef.current?.resume();
            }
          }}
          className="flex min-h-11 min-w-0 items-center justify-center gap-1 rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] px-1.5 text-[11px] font-bold text-[var(--text-primary)] hover:border-[var(--primary)] hover:bg-[var(--surface-hover)] disabled:opacity-45 sm:gap-2 sm:px-3 sm:text-xs"
        >
          {playbackStatus === 'playing' ? (
            <Pause size={14} aria-hidden="true" />
          ) : (
            <Play size={14} aria-hidden="true" />
          )}
          <span className="truncate">
            {playbackStatus === 'playing'
              ? 'Pause'
              : playbackStatus === 'paused'
                ? 'Resume'
                : 'Pause'}
          </span>
        </button>
        <button
          type="button"
          disabled={staticView || !geometry}
          aria-label="Reset camera"
          onClick={() => setCamera(DEFAULT_TRAJECTORY_CAMERA)}
          className="flex min-h-11 min-w-0 items-center justify-center gap-1 rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] px-1.5 text-[11px] font-bold text-[var(--text-primary)] hover:border-[var(--primary)] hover:bg-[var(--surface-hover)] sm:gap-2 sm:px-3 sm:text-xs"
        >
          <RotateCcw size={14} aria-hidden="true" />
          <span>Reset<span className="hidden sm:inline"> camera</span></span>
        </button>
      </div>

      <div className="grid grid-cols-[44px_minmax(0,1fr)_44px] gap-1.5 sm:max-w-[520px] sm:gap-2">
        <button
          type="button"
          aria-label="Previous delivery"
          disabled={selectedIndex <= 0}
          onClick={() => moveDelivery(-1)}
          className="grid min-h-11 place-items-center rounded-xl border border-[var(--border)] text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-40"
        >
          <ChevronLeft size={18} aria-hidden="true" />
        </button>
        <AnalyticsPicker
          label="Delivery"
          align="center"
          icon={<ListFilter size={16} />}
          value={selectedPickerValue}
          options={options}
          onChange={(value) => chooseDelivery(value ? Number(value) : 0)}
        />
        <button
          type="button"
          aria-label="Next delivery"
          disabled={selectedIndex < 0 || selectedIndex >= deliveries.length - 1}
          onClick={() => moveDelivery(1)}
          className="grid min-h-11 place-items-center rounded-xl border border-[var(--border)] text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-40"
        >
          <ChevronRight size={18} aria-hidden="true" />
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          aria-pressed={followLatest}
          disabled={!latestBall}
          onClick={() => {
            setFollowLatest(true);
            setSelectedSeq(null);
            if (latestBall) animatorRef.current?.reset();
          }}
          className="min-h-11 rounded-xl border border-[var(--border)] px-3 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--primary)] aria-pressed:border-[var(--primary)] aria-pressed:bg-[var(--primary-soft)] aria-pressed:text-[var(--primary)] disabled:opacity-45"
        >
          {followLatest ? 'Following latest' : 'Follow latest'}
        </button>
        <button
          type="button"
          aria-pressed={staticView}
          disabled={!geometry}
          onClick={() => {
            animatorRef.current?.pause();
            if (staticView && animatorRef.current) {
              setMotionAvailable(true);
              animatorRef.current.reset();
            }
            setStaticView((current) => !current);
          }}
          className="min-h-11 rounded-xl border border-[var(--border)] px-3 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--primary)] aria-pressed:border-[var(--primary)] aria-pressed:bg-[var(--primary-soft)] aria-pressed:text-[var(--primary)] disabled:opacity-45"
        >
          {staticView ? 'Perspective view' : 'Static 2D view'}
        </button>
      </div>

      {geometry && !staticView && (
        <div className="grid grid-cols-6 items-center gap-1 border-t sm:flex sm:flex-wrap sm:gap-1.5 border-[var(--border)] pt-3">
          <span className="col-span-full mr-1 text-[11px] font-semibold text-[var(--text-secondary)]">
            Camera
          </span>
          <button
            type="button"
            aria-label="Orbit camera left"
            onClick={() =>
              handleCamera((current) => ({ ...current, azimuth: current.azimuth - 0.08 }))
            }
            className="grid h-11 w-full place-items-center sm:w-11 rounded-xl border border-[var(--border)] text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
          >
            <ChevronLeft size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Orbit camera right"
            onClick={() =>
              handleCamera((current) => ({ ...current, azimuth: current.azimuth + 0.08 }))
            }
            className="grid h-11 w-full place-items-center sm:w-11 rounded-xl border border-[var(--border)] text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
          >
            <ChevronRight size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Tilt camera up"
            onClick={() =>
              handleCamera((current) => ({ ...current, elevation: current.elevation + 0.05 }))
            }
            className="grid h-11 w-full place-items-center sm:w-11 rounded-xl border border-[var(--border)] text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
          >
            <span aria-hidden="true" className="text-sm">
              ↑
            </span>
          </button>
          <button
            type="button"
            aria-label="Tilt camera down"
            onClick={() =>
              handleCamera((current) => ({ ...current, elevation: current.elevation - 0.05 }))
            }
            className="grid h-11 w-full place-items-center sm:w-11 rounded-xl border border-[var(--border)] text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
          >
            <span aria-hidden="true" className="text-sm">
              ↓
            </span>
          </button>
          <button
            type="button"
            aria-label="Zoom out"
            onClick={() => handleCamera((current) => ({ ...current, zoom: current.zoom - 0.05 }))}
            className="grid h-11 w-full place-items-center sm:w-11 rounded-xl border border-[var(--border)] text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
          >
            <ZoomOut size={15} aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Zoom in"
            onClick={() => handleCamera((current) => ({ ...current, zoom: current.zoom + 0.05 }))}
            className="grid h-11 w-full place-items-center sm:w-11 rounded-xl border border-[var(--border)] text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
          >
            <ZoomIn size={15} aria-hidden="true" />
          </button>
          <span className="col-span-full ml-auto text-[10px] text-[var(--text-secondary)]">
            Drag horizontally · arrow keys orbit/tilt · + / − zoom
          </span>
        </div>
      )}

      <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
        The lime path shows the simulated bounce toward the batter. Release and rebound height are illustrative.
      </p>
      {selectedBall ? (
        <div className="grid gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] p-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start sm:p-3.5">
          <div className="min-w-0">
            <p className="truncate text-sm font-bold text-[var(--text-primary)]">
              {playerName(playerNamesById, selectedBall.bowlerId)} to{' '}
              {playerName(playerNamesById, selectedBall.batterId)}
            </p>
            <p className="mt-1 text-xs tabular-nums text-[var(--text-secondary)]">
              {selectedBall.label} · Seq {selectedBall.seq} · Score {selectedBall.scoreAfter.runs}/
              {selectedBall.scoreAfter.wickets} ({selectedBall.scoreAfter.overs})
            </p>
            <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
              {getDeliveryMarker(selectedBall).ariaLabel}
            </p>
          </div>
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[var(--text-secondary)] sm:justify-end">
            <span className="inline-flex items-center gap-1.5">
              <Gauge size={14} aria-hidden="true" className="text-[var(--primary)]" />
              {getValidSpeedKmh(selectedBall.tracking)?.toFixed(1) ?? '—'} km/h
            </span>
            <span>
              Length:{' '}
              {selectedBall.tracking && isEligiblePitchDelivery(selectedBall)
                ? getPitchLengthLabel(selectedBall.tracking.length)
                : 'unavailable'}
            </span>
            <span>
              Landing:{' '}
              {selectedBall.tracking && isEligiblePitchDelivery(selectedBall)
                ? `${selectedBall.tracking.pitchY.toFixed(2)} m · ${formatPitchLateralOffset(selectedBall.tracking.pitchX)}`
                : 'unavailable'}
            </span>
          </div>
        </div>
      ) : (
        <p className="rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] p-3 text-xs text-[var(--text-secondary)]">
          No deliveries are available in this cycle yet. The diagram does not create tracking data.
        </p>
      )}

      {dragging && (
        <span className="sr-only" role="status">
          Camera orbiting.
        </span>
      )}
    </section>
  );
}
