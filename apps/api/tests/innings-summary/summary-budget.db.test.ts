import { afterAll, expect, it } from 'vitest';
import { createGeminiBudget } from '../../src/modules/ai/gemini.budget.js';
import { createTestPool, prepareTestDatabase } from '../helpers.js';

const pool = createTestPool();
afterAll(async () => { await pool.end(); });

it('isolates concurrent summary reservations from Ask and moderation across quota resets', async () => {
  await prepareTestDatabase(pool);
  const limits = { dailyLimit: 2, moderationReserve: 1, summaryDailyLimit: 3 };
  const reserve = createGeminiBudget(pool, limits);
  const previous = (await pool.query('SELECT * FROM gemini_request_budget')).rows[0];
  try {
    await pool.query(`UPDATE gemini_request_budget SET quota_day=NULL, quota_minute=NULL,
      summary_day=NULL, summary_minute=NULL`);
    const results = await Promise.all(Array.from({ length: 5 }, () => reserve('innings_summary')));
    expect(results.filter(Boolean)).toHaveLength(2);
    await pool.query('UPDATE gemini_request_budget SET summary_minute=NULL');
    expect(await reserve('innings_summary')).toBe(true);
    expect(await reserve('innings_summary')).toBe(false);
    expect(await reserve('ask')).toBe(true);
    expect(await reserve('ask')).toBe(false);
    expect(await reserve('moderation')).toBe(true);
    expect(await reserve('moderation')).toBe(false);
    await pool.query('UPDATE gemini_request_budget SET summary_day=summary_day-1, summary_minute=NULL');
    expect(await reserve('innings_summary')).toBe(true);
    expect(await reserve('ask')).toBe(false);
    expect(await createGeminiBudget(pool, { ...limits, lifetimeLimit: 1 })('innings_summary')).toBe(false);
    expect(await createGeminiBudget(pool, { ...limits, summaryDailyLimit: 0 })('innings_summary')).toBe(false);
  } finally {
    await pool.query(`UPDATE gemini_request_budget SET lifetime_requests=$1, quota_day=$2, daily_requests=$3,
      quota_minute=$4, minute_requests=$5, summary_day=$6, summary_requests=$7,
      summary_minute=$8, summary_minute_requests=$9`, [
      previous.lifetime_requests, previous.quota_day, previous.daily_requests, previous.quota_minute,
      previous.minute_requests, previous.summary_day, previous.summary_requests, previous.summary_minute,
      previous.summary_minute_requests,
    ]);
  }
});
