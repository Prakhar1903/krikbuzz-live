import { runBatchSimulation } from './simulation-runner.js';

const summary = runBatchSimulation(100, 20261221);

console.log(`Matches simulated:          ${summary.matchesSimulated}`);
console.log(`Total innings:              ${summary.totalInnings}`);
console.log(`Total deliveries:           ${summary.totalDeliveries}`);
console.log(`Total legal deliveries:     ${summary.totalLegalDeliveries}`);
console.log(`Total wides:                ${summary.totalWides}`);
console.log(`Total no-balls:             ${summary.totalNoBalls}`);
console.log(`Total wickets:              ${summary.totalWickets}`);
console.log('');
console.log(`First-innings average:      ${summary.firstInningsAvg}`);
console.log(`First-innings median:       ${summary.firstInningsMedian}`);
console.log(`Lowest first-innings score: ${summary.firstInningsMin}`);
console.log(`Highest first-innings score:${summary.firstInningsMax}`);
console.log(`10th percentile score:      ${summary.firstInningsP10}`);
console.log(`90th percentile score:      ${summary.firstInningsP90}`);
console.log('');
console.log(`Average wickets / innings:  ${summary.avgWicketsPerInnings}`);
console.log(`Average strike rate:        ${summary.avgStrikeRate}`);
console.log(`Boundary frequency:         ${summary.boundaryFrequencyPct}%`);
console.log(`Wide frequency:             ${summary.wideFrequencyPct}%`);
console.log(`No-ball frequency:          ${summary.noBallFrequencyPct}%`);
console.log('');
console.log(`Matches won batting first:  ${summary.winsBattingFirst}`);
console.log(`Matches won chasing:        ${summary.winsChasing}`);
console.log(`Tied matches:               ${summary.ties}`);
console.log('');
console.log(`Invalid states:             ${summary.invalidStates}`);
console.log(`Failed invariants:          ${summary.failedInvariants.length}`);
console.log(`Execution time:             ${summary.durationMs} ms`);

if (summary.failedInvariants.length > 0 || summary.invalidStates > 0) {
  console.error('Invariant failures detected:');
  for (const err of summary.failedInvariants.slice(0, 20)) {
    console.error(`  - ${err}`);
  }
  process.exitCode = 1;
}
