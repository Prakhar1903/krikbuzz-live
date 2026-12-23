import type { ConnectionStatus, PublicBall, ScorecardResponse } from '../../types/liveMatch';
import type {
  PersonalLeaderboardStats,
  PredictionBucket,
  PredictionStateResponse,
  PublicPrediction,
} from '../../types/predictions';
import type { LiveScoreOverlay } from '../../utils/liveMatchReducer';
import { ActivePrediction } from './ActivePrediction';
import { PredictionCard } from './PredictionCard';
import { PredictionHistory } from './PredictionHistory';
import { PredictionResult } from './PredictionResult';
import { PredictionRules } from './PredictionRules';
import { PredictionStats } from './PredictionStats';

export interface PredictionsPanelProps {
  readonly predictionState: PredictionStateResponse | null;
  readonly personalStats: PersonalLeaderboardStats | null;
  readonly loading: boolean;
  readonly syncing: boolean;
  readonly statsLoading: boolean;
  readonly stateError: string | null;
  readonly connectionStatus: ConnectionStatus;
  readonly scorecard: ScorecardResponse | null;
  readonly liveOverlay: LiveScoreOverlay | null;
  readonly feedDeliveries: readonly PublicBall[];
  readonly selectedBucket: PredictionBucket | null;
  readonly submitting: boolean;
  readonly submitError: string | null;
  readonly ambiguousSubmitError: boolean;
  readonly transitionNotice: string | null;
  readonly newlySettledResult: PublicPrediction | null;
  readonly onSelectBucket: (bucket: PredictionBucket) => void;
  readonly onLockIn: () => void;
  readonly onRetryLoad: () => void;
  readonly onDismissResultReveal: () => void;
  readonly onDismissTransitionNotice: () => void;
}

export function PredictionsPanel({
  predictionState,
  personalStats,
  loading,
  syncing,
  statsLoading,
  stateError,
  connectionStatus,
  scorecard,
  liveOverlay,
  feedDeliveries,
  selectedBucket,
  submitting,
  submitError,
  ambiguousSubmitError,
  transitionNotice,
  newlySettledResult,
  onSelectBucket,
  onLockIn,
  onRetryLoad,
  onDismissResultReveal,
  onDismissTransitionNotice,
}: PredictionsPanelProps) {
  const activePrediction = predictionState?.activePrediction ?? null;
  const recentResults = predictionState?.recentResults ?? [];

  return (
    <div className="space-y-4 sm:space-y-5">
      <PredictionStats stats={personalStats} loading={statsLoading} />

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.45fr)_minmax(290px,1fr)]">
        <div className="min-w-0 space-y-5">
          <PredictionCard
            variant="expanded"
            predictionState={predictionState}
            loading={loading}
            syncing={syncing}
            stateError={stateError}
            connectionStatus={connectionStatus}
            scorecard={scorecard}
            liveOverlay={liveOverlay}
            feedDeliveries={feedDeliveries}
            selectedBucket={selectedBucket}
            submitting={submitting}
            submitError={submitError}
            ambiguousSubmitError={ambiguousSubmitError}
            transitionNotice={transitionNotice}
            onSelectBucket={onSelectBucket}
            onLockIn={onLockIn}
            onRetryLoad={onRetryLoad}
            onDismissTransitionNotice={onDismissTransitionNotice}
          />

          {newlySettledResult && (
            <PredictionResult result={newlySettledResult} onDismiss={onDismissResultReveal} />
          )}

          {activePrediction && (
            <ActivePrediction
              activePrediction={activePrediction}
              feedDeliveries={feedDeliveries}
              scorecard={scorecard}
              liveOverlay={liveOverlay}
            />
          )}
        </div>

        <div className="min-w-0 space-y-5">
          <PredictionHistory
            recentResults={recentResults}
            currentCycleNumber={predictionState?.cycleNumber ?? scorecard?.match.cycleNumber ?? null}
          />
          <PredictionRules />
        </div>
      </div>
    </div>
  );
}
