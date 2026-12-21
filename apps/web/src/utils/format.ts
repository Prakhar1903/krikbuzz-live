export function getInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter((part) => part.length > 0);

  if (parts.length === 0) {
    return 'KB';
  }
  const first = parts[0]?.[0] ?? '';
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : (parts[0]?.[1] ?? '');
  return `${first}${last}`.toUpperCase();
}

export function formatUptime(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const days = Math.floor(safe / 86400);
  const hours = Math.floor((safe % 86400) / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;

  if (days > 0) return `${days}d ${hours}h ${minutes}m`;
  if (hours > 0) return `${hours}h ${minutes}m ${seconds}s`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

export function getTeamAbbreviation(teamName: string): string {
  const normalized = teamName.trim().toLowerCase();
  if (normalized === 'india') return 'IND';
  if (normalized === 'australia') return 'AUS';
  if (normalized === 'england') return 'ENG';
  if (normalized === 'pakistan') return 'PAK';
  if (normalized === 'south africa') return 'SA';
  if (normalized === 'new zealand') return 'NZ';
  if (normalized === 'sri lanka') return 'SL';
  if (normalized === 'west indies') return 'WI';
  return teamName.trim().slice(0, 3).toUpperCase();
}

export function getTeamFlagPath(teamName: string): string | null {
  const normalized = teamName.trim().toLowerCase();
  if (normalized === 'india') return '/flags/in.svg';
  if (normalized === 'australia') return '/flags/au.svg';
  return null;
}

export function getTeamAccentColor(teamName: string): string {
  const normalized = teamName.trim().toLowerCase();
  if (normalized === 'india') return 'var(--team-india)';
  if (normalized === 'australia') return 'var(--team-australia)';
  return '#94a3b8';
}

export function getShortVenue(venue: string): string {
  const parts = venue.split(',');
  const city = parts[parts.length - 1]?.trim();
  return city && city.length > 0 ? city : venue;
}
