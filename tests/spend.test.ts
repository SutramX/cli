import assert from 'node:assert/strict';
import { test } from 'node:test';
import { capRoom, overBudget, renderSpend, usd, type SpendRule, type SpendSummary } from '../src/spend.js';

const SUMMARY: SpendSummary = {
    asOf: '2026-12-11T10:00:00.000Z',
    totals: { todayUsd: 130, monthToDateUsd: 900, forecastUsd: 2600, status: 'alert' },
    providers: [
        { sourceId: 's1', provider: 'openai', label: 'prod', todayUsd: 120, monthToDateUsd: 600, forecastUsd: 1800, normalDailyUsd: 20, dataAsOf: '2026-12-11T09:55:00.000Z', status: 'alert' },
        { sourceId: 's2', provider: 'supabase', label: 'db', todayUsd: 10, monthToDateUsd: 300, forecastUsd: 800, normalDailyUsd: 11, dataAsOf: null, status: 'normal', estimateOnly: true },
    ],
};
const RULES: SpendRule[] = [
    { id: 'r1', sourceId: 's1', kind: 'daily_cap', amountUsd: 150, enabled: true },
    { id: 'r2', sourceId: null, kind: 'monthly_cap', amountUsd: 2000, enabled: true },
    { id: 'r3', sourceId: 's2', kind: 'daily_cap', amountUsd: 1, enabled: false },
    { id: 'r4', sourceId: null, kind: 'spike', amountUsd: null, enabled: true },
    { id: 'r5', sourceId: 'gone', kind: 'daily_cap', amountUsd: 1, enabled: true },
];

test('capRoom: only enabled caps on known sources, verdict per cap', () => {
    assert.deepEqual(capRoom(SUMMARY, RULES).map((cap) => [cap.kind, cap.leftUsd, cap.verdict]), [['daily', 30, 'ok'], ['monthly', 1100, 'ok']]);
    assert.equal(capRoom(SUMMARY, RULES, 20)[0].verdict, 'tight');
    const over = capRoom(SUMMARY, RULES, 50);
    assert.equal(over[0].verdict, 'would_exceed');
    assert.equal(overBudget(over), true);
    assert.equal(overBudget(capRoom(SUMMARY, RULES, 5)), false);
    assert.equal(capRoom(SUMMARY, [{ ...RULES[0], amountUsd: 100 }])[0].verdict, 'already_over');
});

test('renderSpend: table, estimate marker, no-caps hint, empty workspace', () => {
    const text = renderSpend({ summary: SUMMARY, caps: capRoom(SUMMARY, RULES, 50), plannedUsd: 50 });
    assert.match(text, /supabase: db \(estimate\)/);
    assert.match(text, /AFTER \$50\.00/);
    assert.match(text, /would_exceed/);
    assert.match(renderSpend({ summary: SUMMARY, caps: [], plannedUsd: 0 }), /No daily or monthly cap is set/);
    assert.match(renderSpend({ summary: { ...SUMMARY, providers: [] }, caps: [], plannedUsd: 0 }), /No spend sources are connected/);
    assert.equal(usd(1234.5), '$1,234.50');
});
