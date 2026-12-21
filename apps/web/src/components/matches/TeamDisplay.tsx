import { getTeamAbbreviation, getTeamAccentColor, getTeamFlagPath } from '../../utils/format';

export interface TeamDisplayProps {
  name: string;
  align: 'left' | 'right';
}

export function TeamFlag({ teamName }: { teamName: string }) {
  const flagPath = getTeamFlagPath(teamName);
  const abbr = getTeamAbbreviation(teamName);
  const isWideFlag = teamName.trim().toLowerCase() === 'australia';

  if (!flagPath) {
    return (
      <div
        aria-hidden="true"
        className="scoreboard-flag-frame flex h-[34px] w-[51px] items-center justify-center font-display text-[17px] font-bold tracking-[0.08em] text-white sm:h-[40px] sm:w-[60px]"
      >
        {abbr}
      </div>
    );
  }

  // Match official proportions (3:2 India, 2:1 Australia) without clipping cantons or stars
  const frameClass = isWideFlag
    ? 'h-[34px] w-[68px] sm:h-[40px] sm:w-[80px]'
    : 'h-[34px] w-[51px] sm:h-[40px] sm:w-[60px]';

  return (
    <div className={`scoreboard-flag-frame shrink-0 ${frameClass}`}>
      <img
        src={flagPath}
        alt={`${teamName} flag`}
        width={isWideFlag ? 80 : 60}
        height={40}
        className="h-full w-full object-contain"
      />
    </div>
  );
}

export function TeamDisplay({ name, align }: TeamDisplayProps) {
  const abbr = getTeamAbbreviation(name);
  const accent = getTeamAccentColor(name);

  return (
    <div
      className={`flex min-w-0 flex-1 flex-col items-center gap-2.5 sm:gap-3 ${
        align === 'left' ? 'md:items-end md:text-right' : 'md:items-start md:text-left'
      }`}
    >
      <div className="relative">
        <TeamFlag teamName={name} />
        <span
          aria-hidden="true"
          className="absolute -bottom-[5px] left-1/2 h-[2.5px] w-7 -translate-x-1/2 rounded-full"
          style={{ backgroundColor: accent }}
        />
      </div>

      <div className="min-w-0">
        <p className="font-display truncate text-[28px] leading-[0.96] font-extrabold tracking-[0.02em] text-white uppercase sm:hidden">
          {abbr}
        </p>
        <p className="font-display hidden text-[clamp(28px,3.6vw,44px)] leading-[0.96] font-extrabold tracking-[0.015em] text-white uppercase sm:block">
          {name}
        </p>
      </div>
    </div>
  );
}
