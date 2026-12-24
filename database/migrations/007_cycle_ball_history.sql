-- Keep cycle-scoped wagon-wheel history reads bounded as match history grows.
CREATE INDEX balls_match_cycle_seq_idx
  ON balls (match_id, cycle_id, seq);
