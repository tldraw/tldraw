import { expect, test } from '@playwright/test'
import {
	caseKey,
	metrics,
	sizes,
	workloads,
	type Workload,
} from '../../../../../../internal/shared/perf'

const origin = 'http://localhost:3000'
const values = Object.fromEntries(Object.keys(metrics).map((k) => [k, 17]))
const results = Object.fromEntries(
	(Object.keys(workloads) as Workload[]).flatMap((s) =>
		sizes.flatMap((n) => [true, false].map((open) => [caseKey(s, n, open), values]))
	)
)
const run = {
	id: 'a'.repeat(64),
	revision: 'b'.repeat(40),
	date: '2026-01-01T00:00:00.000Z',
	machine: 'M4',
	chrome: '158',
	os: 'macOS',
	viewport: '1280x720',
	budget: 16.7,
	repetitions: 5,
	results,
}

test('loads only the summary until measurements are expanded', async ({ page }) => {
	let requests = 0
	await page.route('**/perf/data/history.json', (route) =>
		route.fulfill({
			json: {
				version: 1,
				runs: [
					run,
					{ ...run, id: 'c'.repeat(64), machine: 'M2', date: '2026-01-02T00:00:00.000Z' },
				],
			},
		})
	)
	await page.route('**/perf/data/runs/*', (route) => {
		requests++
		return route.fulfill({
			json: Object.fromEntries(Object.keys(results).map((k) => [k, Array(5).fill(values)])),
		})
	})
	await page.goto(origin + '/perf/')
	await expect(page.locator('#charts article')).toHaveCount(4)
	await page.getByRole('combobox', { name: 'Machine' }).click()
	await page.getByRole('option', { name: 'All machines' }).click()
	await page.getByRole('combobox', { name: 'Compare with' }).click()
	await page.getByRole('option', { name: /M4/ }).click()
	await expect(page.getByRole('status').filter({ hasText: 'different environments' })).toBeVisible()
	await page.getByRole('button', { name: 'History' }).click()
	await page.getByRole('button', { name: /Main thread CPU/ }).click()
	await page.reload()
	await expect(page.getByRole('heading', { name: /Main thread CPU/ })).toBeVisible()
	await expect(page.getByRole('button', { name: 'History' })).toHaveAttribute(
		'aria-pressed',
		'true'
	)
	expect(requests).toBe(0)
	await page.getByText('Individual measurements', { exact: true }).click()
	await expect(page.locator('details tr')).toHaveCount(25)
	await page.getByRole('button', { name: /P95 frame time/ }).click()
	expect(requests).toBe(1)
})
test('recovers from an unavailable history feed', async ({ page }) => {
	await page.route('**/perf/data/history.json', (route) => route.fulfill({ status: 503 }))
	await page.goto(origin + '/perf')
	await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
	await page.route('**/perf/data/history.json', (route) =>
		route.fulfill({ json: { version: 1, runs: [run] } })
	)
	await page.getByRole('button', { name: 'Try again' }).click()
	await expect(page.locator('tbody tr')).toHaveCount(24)
})
test('the editor does not request the dashboard or its data', async ({ page }) => {
	const requests: string[] = []
	page.on('request', (request) => requests.push(new URL(request.url()).pathname))
	await page.goto(origin + '/')
	expect(requests.filter((path) => /^\/(perf[/.]|assets\/perf-|src\/perf\/)/.test(path))).toEqual(
		[]
	)
})

test('distinguishes an unpublished feed from a missing shared run', async ({ page }) => {
	await page.route('**/perf/data/history.json', (route) => route.fulfill({ status: 404 }))
	await page.goto(origin + '/perf')
	await expect(page.getByText('No benchmark runs have been published yet.')).toBeVisible()
	await page.route('**/perf/data/history.json', (route) =>
		route.fulfill({ json: { version: 1, runs: [run] } })
	)
	await page.goto(origin + '/perf?run=missing')
	await expect(page.locator('#dashboard')).toBeHidden()
	await page.getByRole('link', { name: 'View the latest run' }).click()
	await expect(page.locator('#dashboard')).toBeVisible()
})

test('keeps identical CPU models separate across history, comparisons and shared links', async ({
	page,
}) => {
	const a = { ...run, machineId: '1111111111111111', cores: 10, memory: 16 * 2 ** 30 }
	const b = {
		...a,
		id: 'b'.repeat(64),
		machineId: '2222222222222222',
		date: '2026-01-02T00:00:00.000Z',
	}
	const c = { ...a, id: 'c'.repeat(64), date: '2026-01-03T00:00:00.000Z' }
	await page.route('**/perf/data/history.json', (route) =>
		route.fulfill({ json: { version: 1, runs: [a, b, c] } })
	)
	await page.goto(origin + '/perf')
	const machine = page.getByRole('combobox', { name: 'Machine' })
	await expect(machine).toContainText('11111111')
	await page.getByRole('combobox', { name: 'Run', exact: true }).click()
	await expect(page.getByRole('option')).toHaveCount(2)
	await page.keyboard.press('Escape')
	await expect(page.getByRole('combobox', { name: 'Compare with' })).toContainText('2026-01-01')
	await page.getByRole('button', { name: 'Run details' }).click()
	await expect(page.getByRole('dialog')).toContainText('16 GiB')
	await page.getByRole('button', { name: 'Done' }).click()
	await page.getByRole('button', { name: 'History' }).click()
	const points = page.locator('#charts svg').first().locator('circle')
	await expect(points).toHaveCount(4)
	await machine.click()
	await page.getByRole('option', { name: /22222222/ }).click()
	await page.reload()
	await expect(machine).toContainText('22222222')
	await expect(page.getByRole('combobox', { name: 'Run', exact: true })).toContainText('2026-01-02')
	await page.getByRole('combobox', { name: 'Compare with' }).click()
	await expect(page.getByRole('option')).toHaveCount(1)
	await page.keyboard.press('Escape')
	await expect(points).toHaveCount(2)
	await machine.click()
	await page.getByRole('option', { name: 'All machines' }).click()
	await expect(points).toHaveCount(6)
	await expect(page.locator('#warning')).toBeVisible()
	await page.goto(origin + '/perf?machine=' + a.machineId + '&run=' + b.id)
	await expect(page.locator('#dashboard')).toBeHidden()
	await expect(page.getByText('A linked run is unavailable.', { exact: false })).toBeVisible()
})

test('uses the mobile sidebar to choose a machine and metric', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 })
	await page.route('**/perf/data/history.json', (route) =>
		route.fulfill({ json: { version: 1, runs: [run] } })
	)
	await page.goto(origin + '/perf')
	await page.getByRole('button', { name: 'Choose machine or metric' }).click()
	await page.getByRole('combobox', { name: 'Machine' }).click()
	const option = page.getByRole('option', { name: 'All machines' })
	await expect(option).toBeVisible()
	expect(
		await option.evaluate((el) => {
			const rect = el.getBoundingClientRect()
			return el.contains(
				document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
			)
		})
	).toBe(true)
	await option.click()
	await page.getByRole('button', { name: 'How we measure' }).click()
	await page.getByRole('button', { name: 'Done' }).click()
	await page.getByRole('button', { name: 'Missed frames (%)' }).click()
	await expect(page.getByRole('dialog')).toHaveCount(0)
	await expect(page.getByRole('heading', { name: 'Missed frames (%)' })).toBeVisible()
})
