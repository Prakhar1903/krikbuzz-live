import type { LiveDeliveryMoment } from '../../utils/liveDeliveryMoment';

const LABELS = {
  milestone: 'TEAM',
  four: 'FOUR',
  six: 'SIX',
  wicket: 'WICKET',
} as const;

export function LiveMomentCue({
  moment,
  compact = false,
  stage = false,
}: {
  readonly moment: LiveDeliveryMoment | null;
  readonly compact?: boolean;
  readonly stage?: boolean;
}) {
  if (!moment) return null;

  return (
    <span
      aria-hidden="true"
      className={`kb-live-moment kb-live-moment--${moment.kind} ${
        compact ? 'kb-live-moment--compact' : ''
      } ${stage ? 'kb-live-moment--stage' : ''}`}
    >
      {!compact && moment.kind !== 'milestone' && (
        <svg
          className="kb-live-moment__mark"
          width="26"
          height="20"
          viewBox="0 0 26 20"
          fill="none"
        >
          {moment.kind === 'four' && (
            <path d="M2 15C7 15 9 5 14 5s5 5 10 5" stroke="currentColor" strokeWidth="2" />
          )}
          {moment.kind === 'six' && (
            <path d="M2 17C8 17 7 11 12 11S16 3 24 3" stroke="currentColor" strokeWidth="2" />
          )}
          {moment.kind === 'wicket' && (
            <>
              <path d="M6 3v14M13 3v14M20 3v14" stroke="currentColor" strokeWidth="2" />
              <path d="M8 3h10" stroke="currentColor" strokeWidth="1.5" />
            </>
          )}
        </svg>
      )}
      <span className="kb-live-moment__label">
        {moment.kind === 'milestone' ? `TEAM ${Math.floor(moment.ball.scoreAfter.runs / 50)*50}` : compact && moment.kind === 'wicket' ? 'WKT' : LABELS[moment.kind]}
      </span>
      {moment.annotation && (
        <span className="kb-live-moment__annotation">
          {compact || stage ? 'NB' : 'NO-BALL'}
        </span>
      )}
    </span>
  );
}
