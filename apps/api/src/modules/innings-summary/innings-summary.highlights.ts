import type {
  InningsHighlight,
  InningsHighlightCategory,
  InningsOverMomentum,
  InningsSummaryStatistics,
} from './innings-summary.types.js';

interface HighlightCandidate {
  readonly key: string;
  readonly type: string;
  readonly category: InningsHighlightCategory;
  readonly score: number;
  readonly title: string;
  readonly description: string;
  readonly primaryMetric: { readonly label: string; readonly value: string };
  readonly secondaryMetrics: readonly { readonly label: string; readonly value: string }[];
  readonly playerIds: readonly string[];
  readonly startSeq?: number;
  readonly endSeq?: number;
  readonly overNumber?: number;
  readonly evidenceRefs: readonly string[];
}

const CATEGORY_ORDER: Record<InningsHighlightCategory, number> = {
  result: 0,
  batting: 1,
  bowling: 2,
  momentum: 3,
  partnership: 4,
  observation: 5,
};

function buildCandidates(
  stats: InningsSummaryStatistics,
  momentum: readonly InningsOverMomentum[],
): HighlightCandidate[] {
  const candidates: HighlightCandidate[] = [];

  // 1. Second-innings match result (highest priority in 2nd innings)
  if (stats.innings === 2 && stats.result) {
    if (stats.result.outcome === 'win') {
      const isChaseWin = stats.result.winnerTeamId === stats.battingTeamId;
      candidates.push({
        key: 'match_result',
        type: isChaseWin ? 'successful_chase' : 'defended_target',
        category: 'result',
        score: 100,
        title: isChaseWin ? 'Chase completed' : 'Target defended',
        description: stats.result.description,
        primaryMetric: {
          label: isChaseWin ? 'Margin' : 'Won by',
          value:
            stats.result.marginType === 'wickets'
              ? `${stats.result.margin} wkts`
              : `${stats.result.margin} runs`,
        },
        secondaryMetrics: [
          { label: 'Final', value: `${stats.runs}/${stats.wickets}` },
          { label: 'Target', value: String(stats.target ?? '-') },
        ],
        playerIds: [],
        startSeq: stats.startSeq,
        endSeq: stats.endSeq,
        evidenceRefs: [`seq:${stats.endSeq}`],
      });
    } else {
      candidates.push({
        key: 'match_result_tie',
        type: 'tied_match',
        category: 'result',
        score: 100,
        title: 'Scores level',
        description: stats.result.description,
        primaryMetric: { label: 'Result', value: 'Tie' },
        secondaryMetrics: [
          { label: 'Final', value: `${stats.runs}/${stats.wickets}` },
          { label: 'Overs', value: stats.overs },
        ],
        playerIds: [],
        startSeq: stats.startSeq,
        endSeq: stats.endSeq,
        evidenceRefs: [`seq:${stats.endSeq}`],
      });
    }
  }

  // 2. Batting highlights (handle tied top scorers cleanly)
  if (stats.topScorers.length === 1) {
    const top = stats.topScorers[0]!;
    const isCentury = top.runs >= 100;
    const isFifty = top.runs >= 50 && top.runs < 100;
    candidates.push({
      key: `batting_top_${top.playerId}`,
      type: isCentury ? 'century' : isFifty ? 'half_century' : 'top_scorer',
      category: 'batting',
      score: isCentury ? 95 : isFifty ? 86 : top.runs >= 25 ? 78 : 65,
      title: isCentury
        ? `${top.name} hits a century`
        : isFifty
          ? `${top.name} passes fifty`
          : `${top.name} leads the scoring`,
      description: `${top.name} scored ${top.runs} off ${top.ballsFaced} balls (${top.fours} fours, ${top.sixes} sixes) at a strike rate of ${top.strikeRate}.`,
      primaryMetric: { label: 'Runs', value: `${top.runs}${top.isOut ? '' : '*'}` },
      secondaryMetrics: [
        { label: 'Balls', value: String(top.ballsFaced) },
        { label: 'SR', value: top.strikeRate },
        { label: '4s / 6s', value: `${top.fours} / ${top.sixes}` },
      ],
      playerIds: [top.playerId],
      evidenceRefs: [`player:${top.playerId}`],
    });
  } else if (stats.topScorers.length > 1) {
    const first = stats.topScorers[0]!;
    const names = stats.topScorers.map((t) => t.name).join(' & ');
    candidates.push({
      key: 'batting_tied_top',
      type: 'tied_top_scorers',
      category: 'batting',
      score: first.runs >= 50 ? 84 : 74,
      title: 'Shared top score',
      description: `${names} shared the top score with ${first.runs} runs each for ${stats.battingTeam}.`,
      primaryMetric: { label: 'Runs each', value: String(first.runs) },
      secondaryMetrics: [
        { label: 'Joint leaders', value: String(stats.topScorers.length) },
        { label: 'Team total', value: `${stats.runs}/${stats.wickets}` },
      ],
      playerIds: stats.topScorers.map((t) => t.playerId),
      evidenceRefs: stats.topScorers.map((t) => `player:${t.playerId}`),
    });
  }

  // Fastest meaningful cameo (different player from sole top scorer)
  const cameo = stats.notableBatters.find(
    (b) =>
      b.ballsFaced >= 8 &&
      b.runs >= 20 &&
      Number(b.strikeRate) >= 150 &&
      (stats.topScorers.length !== 1 || b.playerId !== stats.topScorers[0]!.playerId),
  );
  if (cameo) {
    candidates.push({
      key: `batting_cameo_${cameo.playerId}`,
      type: 'fast_contribution',
      category: 'batting',
      score: 68,
      title: `Quick runs from ${cameo.name}`,
      description: `${cameo.name} added ${cameo.runs} from ${cameo.ballsFaced} balls at a strike rate of ${cameo.strikeRate}.`,
      primaryMetric: { label: 'Strike rate', value: cameo.strikeRate },
      secondaryMetrics: [
        { label: 'Runs', value: `${cameo.runs}${cameo.isOut ? '' : '*'}` },
        { label: 'Balls', value: String(cameo.ballsFaced) },
      ],
      playerIds: [cameo.playerId],
      evidenceRefs: [`player:${cameo.playerId}`],
    });
  }

  // 3. Bowling highlights
  if (stats.bestBowlers.length === 1) {
    const bb = stats.bestBowlers[0]!;
    if (bb.wickets > 0 || bb.legalBalls >= 6) {
      candidates.push({
        key: `bowling_best_${bb.playerId}`,
        type:
          bb.wickets >= 5
            ? 'five_wicket_haul'
            : bb.wickets >= 3
              ? 'three_wicket_haul'
              : bb.wickets > 0
                ? 'best_bowling'
                : 'economical_spell',
        category: 'bowling',
        score: bb.wickets >= 5 ? 92 : bb.wickets >= 3 ? 82 : bb.wickets > 0 ? 74 : 58,
        title:
          bb.wickets >= 3
            ? `${bb.name} strikes ${bb.wickets} times`
            : bb.wickets > 0
              ? `${bb.name} leads the attack`
              : `${bb.name} keeps it tight`,
        description: `${bb.name} finished with ${bb.wickets}/${bb.runsConceded} from ${bb.overs} overs at an economy rate of ${bb.economy}.`,
        primaryMetric: {
          label: 'Figures',
          value: `${bb.wickets}/${bb.runsConceded}`,
        },
        secondaryMetrics: [
          { label: 'Overs', value: bb.overs },
          { label: 'Economy', value: bb.economy },
        ],
        playerIds: [bb.playerId],
        evidenceRefs: [`player:${bb.playerId}`],
      });
    }
  } else if (stats.bestBowlers.length > 1) {
    const first = stats.bestBowlers[0]!;
    if (first.wickets > 0) {
      const names = stats.bestBowlers.map((b) => b.name).join(' & ');
      candidates.push({
        key: 'bowling_tied_best',
        type: 'tied_best_bowling',
        category: 'bowling',
        score: first.wickets >= 3 ? 80 : 72,
        title: 'Shared best figures',
        description: `${names} each finished with ${first.wickets}/${first.runsConceded} for ${stats.bowlingTeam}.`,
        primaryMetric: {
          label: 'Figures each',
          value: `${first.wickets}/${first.runsConceded}`,
        },
        secondaryMetrics: [
          { label: 'Joint leaders', value: String(stats.bestBowlers.length) },
          { label: 'Wickets', value: String(stats.wickets) },
        ],
        playerIds: stats.bestBowlers.map((b) => b.playerId),
        evidenceRefs: stats.bestBowlers.map((b) => `player:${b.playerId}`),
      });
    }
  }

  // 4. Momentum highlights: highest-scoring over & multi-wicket over
  if (momentum.length > 0) {
    const maxOverRuns = Math.max(...momentum.map((o) => o.runs));
    const topOvers = momentum.filter((o) => o.runs === maxOverRuns);
    const chosenOver = topOvers[0]!;
    if (maxOverRuns > 0) {
      const tieNote =
        topOvers.length > 1
          ? ` (matched in Over ${topOvers.slice(1).map((o) => o.overNumber).join(', ')})`
          : '';
      candidates.push({
        key: `momentum_over_${chosenOver.overNumber}`,
        type: 'highest_scoring_over',
        category: 'momentum',
        score: maxOverRuns >= 16 ? 76 : maxOverRuns >= 10 ? 70 : 54,
        title:
          topOvers.length > 1
            ? `Joint-biggest over: Over ${chosenOver.overNumber}`
            : `Over ${chosenOver.overNumber} accelerates`,
        description: `Over ${chosenOver.overNumber} produced ${chosenOver.runs} runs (${chosenOver.boundaries} boundaries)${tieNote}.`,
        primaryMetric: { label: 'Over runs', value: String(chosenOver.runs) },
        secondaryMetrics: [
          { label: 'Over', value: `Over ${chosenOver.overNumber}` },
          { label: 'Score after', value: `${chosenOver.cumulativeRuns}/${chosenOver.cumulativeWickets}` },
        ],
        playerIds: [],
        startSeq: chosenOver.startSeq,
        endSeq: chosenOver.endSeq,
        overNumber: chosenOver.overNumber,
        evidenceRefs: [`over:${chosenOver.overNumber}`],
      });
    }

    const wicketOvers = momentum
      .filter((o) => o.wickets >= 2)
      .sort((a, b) => b.wickets - a.wickets || a.runs - b.runs || a.overNumber - b.overNumber);
    if (wicketOvers.length > 0) {
      const wo = wicketOvers[0]!;
      candidates.push({
        key: `bowling_multi_wicket_over_${wo.overNumber}`,
        type: 'multi_wicket_over',
        category: 'bowling',
        score: 77,
        title: `${wo.wickets} wickets in Over ${wo.overNumber}`,
        description: `${stats.bowlingTeam} claimed ${wo.wickets} wickets in Over ${wo.overNumber} while conceding ${wo.runs} runs.`,
        primaryMetric: { label: 'Wickets', value: String(wo.wickets) },
        secondaryMetrics: [
          { label: 'Over', value: `Over ${wo.overNumber}` },
          { label: 'Conceded', value: `${wo.runs} runs` },
        ],
        playerIds: [],
        startSeq: wo.startSeq,
        endSeq: wo.endSeq,
        overNumber: wo.overNumber,
        evidenceRefs: [`over:${wo.overNumber}`],
      });
    }
  }

  // 5. Partnership highlight
  if (stats.highestPartnership && stats.highestPartnership.runs >= 15) {
    const hp = stats.highestPartnership;
    candidates.push({
      key: 'partnership_highest',
      type: 'highest_partnership',
      category: 'partnership',
      score: hp.runs >= 50 ? 79 : hp.runs >= 30 ? 71 : 60,
      title: `${hp.positionLabel} stand`,
      description: `${hp.batterNames[0]} and ${hp.batterNames[1]} put on ${hp.runs} runs from ${hp.legalBalls} legal balls.`,
      primaryMetric: { label: 'Partnership', value: String(hp.runs) },
      secondaryMetrics: [
        { label: 'Legal balls', value: String(hp.legalBalls) },
        { label: 'Stand', value: hp.positionLabel },
      ],
      playerIds: [...hp.batterIds],
      evidenceRefs: hp.batterIds.map((id) => `player:${id}`),
    });
  }

  // 6. Phase highlight (Powerplay or Death overs)
  const death = stats.phases.find((p) => p.phase === 'death');
  if (death && death.legalBalls >= 12) {
    candidates.push({
      key: 'phase_death',
      type: 'death_overs_finish',
      category: 'momentum',
      score: Number(death.runRate) >= 10 ? 73 : 56,
      title: 'Death-overs surge',
      description: `${stats.battingTeam} scored ${death.runs}/${death.wickets} in ${death.oversRange} at ${death.runRate} runs per over.`,
      primaryMetric: { label: 'Death RR', value: death.runRate },
      secondaryMetrics: [
        { label: 'Phase score', value: `${death.runs}/${death.wickets}` },
        { label: 'Boundaries', value: String(death.boundaries) },
      ],
      playerIds: [],
      evidenceRefs: [`phase:death`],
    });
  }

  // 7. Guaranteed factual observations for short / zero-boundary / wicketless innings
  candidates.push({
    key: 'obs_final_total',
    type: 'innings_total',
    category: 'observation',
    score: 30,
    title: `${stats.battingTeam} post ${stats.runs}/${stats.wickets}`,
    description: `${stats.battingTeam} finished on ${stats.runs}/${stats.wickets} from ${stats.overs} overs at a run rate of ${stats.runRate}.`,
    primaryMetric: { label: 'Total', value: `${stats.runs}/${stats.wickets}` },
    secondaryMetrics: [
      { label: 'Overs', value: stats.overs },
      { label: 'Run rate', value: stats.runRate },
    ],
    playerIds: [],
    startSeq: stats.startSeq,
    endSeq: stats.endSeq,
    evidenceRefs: [`seq:${stats.endSeq}`],
  });

  candidates.push({
    key: 'obs_boundaries',
    type: 'boundary_tally',
    category: 'observation',
    score: 25,
    title:
      stats.fours + stats.sixes > 0
        ? `${stats.fours + stats.sixes} boundaries struck`
        : 'No boundaries recorded',
    description:
      stats.fours + stats.sixes > 0
        ? `${stats.battingTeam} hit ${stats.fours} fours and ${stats.sixes} sixes, contributing ${stats.boundaryRuns} boundary runs.`
        : `${stats.battingTeam} completed the innings without a four or six across ${stats.overs} overs.`,
    primaryMetric: { label: 'Boundary runs', value: String(stats.boundaryRuns) },
    secondaryMetrics: [
      { label: 'Fours', value: String(stats.fours) },
      { label: 'Sixes', value: String(stats.sixes) },
    ],
    playerIds: [],
    evidenceRefs: [],
  });

  candidates.push({
    key: 'obs_extras_dots',
    type: 'extras_and_dots',
    category: 'observation',
    score: 20,
    title: 'Extras and dot balls',
    description: `${stats.bowlingTeam} conceded ${stats.extras.total} extras while bowling ${stats.dotBalls} dot balls.`,
    primaryMetric: { label: 'Extras', value: String(stats.extras.total) },
    secondaryMetrics: [
      { label: 'Dot balls', value: String(stats.dotBalls) },
      { label: 'Wides / NB', value: `${stats.extras.wides} / ${stats.extras.noBalls}` },
    ],
    playerIds: [],
    evidenceRefs: [],
  });

  return candidates;
}

export function selectInningsHighlights(params: {
  readonly statistics: InningsSummaryStatistics;
  readonly momentum: readonly InningsOverMomentum[];
}): readonly InningsHighlight[] {
  const candidates = buildCandidates(params.statistics, params.momentum).sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const catDiff = CATEGORY_ORDER[a.category] - CATEGORY_ORDER[b.category];
    if (catDiff !== 0) return catDiff;
    return a.key.localeCompare(b.key);
  });

  const selected: HighlightCandidate[] = [];
  const usedKeys = new Set<string>();
  const usedCategories = new Set<InningsHighlightCategory>();
  const playerCount = new Map<string, number>();

  const tryPick = (allowDuplicateCategory: boolean, allowRepeatPlayer: boolean): void => {
    for (const c of candidates) {
      if (selected.length >= 3) break;
      if (usedKeys.has(c.key)) continue;
      if (!allowDuplicateCategory && usedCategories.has(c.category)) continue;
      if (
        !allowRepeatPlayer &&
        c.playerIds.length > 0 &&
        c.playerIds.every((pid) => (playerCount.get(pid) ?? 0) >= 1)
      ) {
        continue;
      }
      usedKeys.add(c.key);
      usedCategories.add(c.category);
      for (const pid of c.playerIds) {
        playerCount.set(pid, (playerCount.get(pid) ?? 0) + 1);
      }
      selected.push(c);
    }
  };

  // Pass 1: strict category + player diversity
  tryPick(false, false);
  // Pass 2: allow same category (e.g. if partnership wasn't >= 15) while keeping player diversity
  tryPick(true, false);
  // Pass 3: guaranteed fallback fill to exactly 3 highlights
  tryPick(true, true);

  return selected.slice(0, 3).map((c, idx) => ({
    id: `highlight-${idx + 1}`,
    type: c.type,
    category: c.category,
    title: c.title,
    description: c.description,
    primaryMetric: c.primaryMetric,
    secondaryMetrics: c.secondaryMetrics,
    playerIds: c.playerIds,
    ...(c.startSeq !== undefined ? { startSeq: c.startSeq } : {}),
    ...(c.endSeq !== undefined ? { endSeq: c.endSeq } : {}),
    ...(c.overNumber !== undefined ? { overNumber: c.overNumber } : {}),
    evidenceRefs: c.evidenceRefs,
  }));
}
