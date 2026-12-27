export interface PasswordStrengthResult {
  readonly score: 0 | 1 | 2 | 3 | 4;
  readonly label: 'In the nets' | 'Soft edge' | 'Steady crease' | 'Clean strike' | 'Unbeatable guard';
  readonly hint: string;
}

export function evaluatePasswordStrength(password: string): PasswordStrengthResult {
  if (password.length < 8) {
    const remaining = Math.max(0, 8 - password.length);
    return {
      score: 0,
      label: 'In the nets',
      hint: `Add ${remaining} more character${remaining === 1 ? '' : 's'} to reach 8.`,
    };
  }

  let points = 1;
  if (password.length >= 12) points += 1;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) points += 1;
  if (/\d/.test(password) && /[^a-zA-Z0-9]/.test(password)) points += 1;
  else if (/\d/.test(password) || /[^a-zA-Z0-9]/.test(password)) {
    points = Math.max(points, 2);
  }

  const score = Math.min(4, Math.max(1, points)) as 1 | 2 | 3 | 4;
  if (score === 1) {
    return {
      score,
      label: 'Soft edge',
      hint: 'Add uppercase letters, numbers, or symbols to tighten defense.',
    };
  }
  if (score === 2) {
    return {
      score,
      label: 'Steady crease',
      hint: 'Mix uppercase, digits, or symbols for stronger protection.',
    };
  }
  if (score === 3) {
    return {
      score,
      label: 'Clean strike',
      hint: 'Solid guard — 12+ characters with symbols is unbeatable.',
    };
  }
  return { score, label: 'Unbeatable guard', hint: 'Match-ready password.' };
}
