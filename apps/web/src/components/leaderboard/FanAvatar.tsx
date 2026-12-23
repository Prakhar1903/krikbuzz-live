import { useTheme } from '../../hooks/useTheme';
import { getAvatarColorClasses, getFanInitials, type PodiumMedal } from '../../utils/leaderboardHelpers';

export interface FanAvatarProps {
  readonly userId: string;
  readonly name: string;
  readonly size?: 'xs' | 'sm' | 'md' | 'lg';
  readonly medal?: PodiumMedal;
  readonly isMe?: boolean;
}

const SIZE_CLASSES: Record<NonNullable<FanAvatarProps['size']>, string> = {
  xs: 'h-7 w-7 text-[11px]',
  sm: 'h-9 w-9 text-[12.5px]',
  md: 'h-14 w-14 text-[18px] sm:h-[60px] sm:w-[60px] sm:text-[20px]',
  lg: 'h-[66px] w-[66px] text-[22px] sm:h-[76px] sm:w-[76px] sm:text-[25px]',
};

const MEDAL_RING: Record<PodiumMedal, string> = {
  gold: 'ring-2 ring-[var(--medal-gold)] ring-offset-2 ring-offset-[var(--surface)]',
  silver: 'ring-2 ring-[var(--medal-silver)] ring-offset-2 ring-offset-[var(--surface)]',
  bronze: 'ring-2 ring-[var(--medal-bronze)] ring-offset-2 ring-offset-[var(--surface)]',
};

export function FanAvatar({
  userId,
  name,
  size = 'sm',
  medal,
  isMe = false,
}: FanAvatarProps) {
  const { resolvedTheme } = useTheme();
  const initials = getFanInitials(name);
  const colors = getAvatarColorClasses(userId);
  const ringClass = medal
    ? MEDAL_RING[medal]
    : isMe
      ? 'ring-2 ring-[var(--accent)] ring-offset-1 ring-offset-[var(--surface)]'
      : '';

  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center rounded-full border font-display font-bold tracking-[0.02em] select-none ${SIZE_CLASSES[size]} ${colors[resolvedTheme]} ${ringClass}`}
    >
      {initials}
    </span>
  );
}
