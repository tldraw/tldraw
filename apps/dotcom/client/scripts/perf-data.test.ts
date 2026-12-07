import { afterEach, expect, it, vi } from 'vitest'
import {
	caseKey,
	metrics,
	sizes,
	workloads,
	type History,
	type Run,
	type Values,
	type Workload,
} from '../../../../internal/shared/perf'
import { includePublishedRuns, perfCdn } from './perf-data'

const values = Object.fromEntries(Object.keys(metrics).map((key) => [key, 17])) as Values
const local: Run = {
	id: 'a'.repeat(64),
	revision: 'a'.repeat(40),
	date: '2026-01-02T00:00:00.000Z',
	machine: 'M5',
	os: 'macOS',
	chrome: '158',
	viewport: '1280x720',
	budget: 16.7,
	repetitions: 5,
	results: Object.fromEntries(
		(Object.keys(workloads) as Workload[]).flatMap((s) =>
			sizes.flatMap((n) => [false, true].map((open) => [caseKey(s, n, open), values]))
		)
	),
}

afterEach(() => {
	vi.unstubAllGlobals()
	vi.restoreAllMocks()
})

it('combines local and published history by measurement date without duplicating published local runs', async () => {
	const historical = {
		...local,
		id: 'b'.repeat(64),
		date: '2026-01-03T00:00:00.000Z',
		historicalCommitDate: '2025-12-01T00:00:00.000Z',
	}
	const fetch = vi.fn().mockResolvedValue(Response.json({ version: 1, runs: [local, historical] }))
	vi.stubGlobal('fetch', fetch)
	expect(await includePublishedRuns({ version: 1, runs: [local] })).toEqual({
		version: 1,
		runs: [local, historical],
	})
	expect(fetch).toHaveBeenCalledWith(perfCdn + 'history.json', expect.anything())
})

it.each([
	['missing', async () => new Response(null, { status: 404 })],
	['invalid', async () => Response.json({ version: 1, runs: [{}] })],
	[
		'offline',
		async () => {
			throw new Error('Offline')
		},
	],
] as const)('keeps local runs available when the published index is %s', async (_, request) => {
	vi.spyOn(console, 'warn').mockImplementation(() => {})
	vi.stubGlobal('fetch', request)
	const history: History = { version: 1, runs: [local] }
	expect(await includePublishedRuns(history)).toEqual(history)
})
