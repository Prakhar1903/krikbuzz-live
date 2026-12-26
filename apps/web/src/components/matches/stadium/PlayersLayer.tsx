import { memo } from 'react';
import type { FieldParticipant } from './fieldPositions';
import type { DeliveryTimeline, PlaybackClockState } from './deliveryAction';
import { CricketPlayer } from './CricketPlayer';

export interface PlayersLayerProps {
  readonly participants: readonly FieldParticipant[];
  readonly reducedMotion: boolean;
  readonly showLabels: boolean;
  readonly selectedId: string | null;
  readonly onSelect: (participant: FieldParticipant) => void;
  readonly activeTimelineRef?: React.MutableRefObject<DeliveryTimeline | null>;
  readonly playbackRef?: React.MutableRefObject<PlaybackClockState>;
  readonly bowlerHandWorldPosRef?: React.MutableRefObject<[number, number, number] | null>;
}

export const PlayersLayer = memo(function PlayersLayer({
  participants,
  reducedMotion,
  showLabels,
  selectedId,
  onSelect,
  activeTimelineRef,
  playbackRef,
  bowlerHandWorldPosRef,
}: PlayersLayerProps) {
  return (
    <group name="field-players">
      {participants.map((p) => (
        <CricketPlayer
          key={p.id}
          participant={p}
          reducedMotion={reducedMotion}
          showLabel={showLabels}
          isSelected={selectedId === p.id}
          onSelect={onSelect}
          activeTimelineRef={activeTimelineRef}
          playbackRef={playbackRef}
          bowlerHandWorldPosRef={bowlerHandWorldPosRef}
        />
      ))}
    </group>
  );
});
