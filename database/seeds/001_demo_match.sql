-- Idempotent seed for the default demo match.
-- Uses ON CONFLICT DO NOTHING so repeated runs never duplicate the match
-- or overwrite an existing running match.

INSERT INTO matches (id, team_a, team_b, match_format, venue, status)
VALUES (
  'demo',
  'India',
  'Australia',
  'T20',
  'Wankhede Stadium, Mumbai',
  'scheduled'
)
ON CONFLICT (id) DO NOTHING;
