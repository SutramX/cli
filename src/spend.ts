import type { SutramXApi } from './api.js';
import { table } from './render.js';

/** Spend guard, read only (GET /spend/summary and /spend/rules; docs/indie/07-api-contract.md section 2). */

export interface SpendProvider {
    sourceId: string; provider: string; label: string; todayUsd: number; monthToDateUsd: number; forecastUsd: number | null;
    normalDailyUsd: number | null; dataAsOf: string | null; status: string; estimateOnly?: boolean;
}
export interface SpendSummary {
    asOf: string;
    totals: { todayUsd: number; monthToDateUsd: number; forecastUsd: number | null; status: string; };
    providers: SpendProvider[];
}
export interface SpendRule { id: string; sourceId: string | null; kind: string; amountUsd: number | null; enabled: boolean; }

export interface CapRoom {
    kind: 'daily' | 'monthly'; scope: string; capUsd: number; spentUsd: number; leftUsd: number; afterUsd: number;
    verdict: 'ok' | 'tight' | 'would_exceed' | 'already_over';
}

export function usd(value: number | null | undefined): string {
    return typeof value === 'number' && Number.isFinite(value) ? `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : 'n/a';
}

const round = (value: number) => Math.round(value * 100) / 100;

/** Room under every enabled daily / monthly cap, before and after a planned cost ("tight" = under 10% of the cap left). */
export function capRoom(summary: SpendSummary, rules: SpendRule[], plannedUsd = 0): CapRoom[] {
    const bySource = new Map(summary.providers.map((provider) => [provider.sourceId, provider]));
    const rooms: CapRoom[] = [];
    for (const rule of rules) {
        if (!rule.enabled || typeof rule.amountUsd !== 'number' || (rule.kind !== 'daily_cap' && rule.kind !== 'monthly_cap')) continue;
        const provider = rule.sourceId ? bySource.get(rule.sourceId) : undefined;
        if (rule.sourceId && !provider) continue;
        const daily = rule.kind === 'daily_cap';
        const spent = provider ? (daily ? provider.todayUsd : provider.monthToDateUsd) : (daily ? summary.totals.todayUsd : summary.totals.monthToDateUsd);
        const left = rule.amountUsd - spent;
        const after = left - plannedUsd;
        rooms.push({
            kind: daily ? 'daily' : 'monthly',
            scope: provider ? `${provider.provider}: ${provider.label}` : 'all providers',
            capUsd: rule.amountUsd,
            spentUsd: round(spent),
            leftUsd: round(left),
            afterUsd: round(after),
            verdict: left < 0 ? 'already_over' : after < 0 ? 'would_exceed' : after < rule.amountUsd * 0.1 ? 'tight' : 'ok',
        });
    }
    return rooms;
}

export async function spendReport(api: SutramXApi, plannedUsd = 0) {
    const [summary, rules] = await Promise.all([api.get<SpendSummary>('/spend/summary'), api.get<{ rules: SpendRule[]; }>('/spend/rules')]);
    const providers = summary.providers || [];
    return { summary: { ...summary, providers }, caps: capRoom({ ...summary, providers }, rules.rules || [], plannedUsd), plannedUsd };
}

export type SpendReport = Awaited<ReturnType<typeof spendReport>>;

export function renderSpend(report: SpendReport): string {
    const { summary, caps, plannedUsd } = report;
    if (summary.providers.length === 0) return 'No spend sources are connected. The workspace owner connects them in the dashboard (Spend).';
    const lines = [
        `Today ${usd(summary.totals.todayUsd)} · month to date ${usd(summary.totals.monthToDateUsd)} · forecast ${usd(summary.totals.forecastUsd)} · ${summary.totals.status}`,
        '',
        table(summary.providers.map((provider) => [
            `${provider.provider}: ${provider.label}${provider.estimateOnly ? ' (estimate)' : ''}`, usd(provider.todayUsd), usd(provider.normalDailyUsd),
            usd(provider.monthToDateUsd), usd(provider.forecastUsd), provider.status, provider.dataAsOf || 'never',
        ]), ['PROVIDER', 'TODAY', 'NORMAL/DAY', 'MONTH', 'FORECAST', 'STATUS', 'DATA AS OF']),
        '',
    ];
    if (caps.length === 0) lines.push('No daily or monthly cap is set. Set one in the dashboard (Spend > Rules).');
    else lines.push(table(
        caps.map((cap) => [cap.kind, cap.scope, usd(cap.capUsd), usd(cap.spentUsd), usd(cap.leftUsd), ...(plannedUsd ? [usd(cap.afterUsd)] : []), cap.verdict]),
        ['CAP', 'SCOPE', 'LIMIT', 'SPENT', 'LEFT', ...(plannedUsd ? [`AFTER ${usd(plannedUsd)}`] : []), 'VERDICT'],
    ));
    return lines.join('\n');
}

/** Exit 1 when a planned cost would go over a cap (or a cap is already over), so CI can stop a job. */
export function overBudget(caps: CapRoom[]): boolean {
    return caps.some((cap) => cap.verdict === 'would_exceed' || cap.verdict === 'already_over');
}
