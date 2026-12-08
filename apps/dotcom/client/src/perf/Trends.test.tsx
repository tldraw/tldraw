import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { caseKey, type MicroRun, type Run, type Values } from '../../../../../internal/shared/perf'
import { comparisonRuns, selectRuns, sparkScale } from './data'
import { microCharts, microGroups } from './micro-data'
import { MicroTrends } from './MicroTrends'
import { Charts } from './results'

vi.mock('./controls', () => ({ Menu: () => null, Popup: () => null }))

function run(day: number, value = 20): Run {
	const values: Values = {
		p50: 16,
		p95: value,
		p99: 40,
		fps: 55,
		updates: 80,
		missedPct: 3,
		longFrames: 0,
		cpuMs: 240,
		scriptMs: 120,
		styleMs: 60,
		layoutMs: 50,
	}
	return {
		id: String(day),
		date: new Date(Date.UTC(2026, 0, day)).toISOString(),
		revision: String(day).padStart(40, '0'),
		machineId: 'a',
		machine: 'test',
		chrome: '123',
		os: 'test',
		viewport: '800×600',
		repetitions: 5,
		budget: 16.7,
		results: {
			[caseKey('pan', 3500, false)]: values,
			[caseKey('pan', 3500, true)]: { ...values, p95: value + 10 },
		},
	}
}

it('looks back from the selected commit date, skipping missing cases and different environments', () => {
	const active = { ...run(50), historicalCommitDate: run(31).date }
	const previous = run(30)
	const week = run(23)
	const month = run(1)
	const partial = run(24)
	const runs = [run(45), active, previous, partial, week, { ...run(2), chrome: '124' }, month]
	expect(comparisonRuns(runs, active, (r) => r !== partial).map((c) => c.run)).toEqual([
		previous,
		week,
		month,
	])
	expect(comparisonRuns(runs, month, () => true).map((c) => c.run)).toEqual([
		undefined,
		undefined,
		undefined,
	])
})

it('keeps steady histories flat and small drift proportional, including values below zero', () => {
	expect(sparkScale(Array(200_000).fill(0))(0)).toBe(16)
	const y = sparkScale([100, 101])
	expect(y(100) - y(101)).toBeLessThan(1)
	const signed = sparkScale([-50, 50])
	expect([signed(-50), signed(0), signed(50)]).toEqual([26, 16, 6])
})

let root: Root
let container: HTMLDivElement
beforeEach(() => {
	vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
	vi.stubGlobal(
		'ResizeObserver',
		class {
			observe() {}
			disconnect() {}
		}
	)
	container = document.createElement('div')
	document.body.appendChild(container)
	root = createRoot(container)
})
afterEach(() => {
	act(() => root.unmount())
	container.remove()
	vi.unstubAllGlobals()
})

it('uses the chosen reference throughout, previews all rows, and links the measured revisions', () => {
	const runs = [run(31, 30), run(30, 25), run(24, 20), run(1, 10)]
	const { active, other, timeline } = selectRuns(runs, new URLSearchParams('range=7&compare=24'))!
	const onCompare = vi.fn()
	const onSelect = vi.fn()
	act(() =>
		root.render(
			<Charts
				{...{ active, other, timeline, runs, onCompare, onSelect }}
				choices={[]}
				label={(r) => r.id}
				historyView
				scenario="pan"
				size={3500}
			/>
		)
	)
	const rows = container.querySelectorAll('.history-group .history-row')
	expect(rows).toHaveLength(22)
	expect(rows[0].lastElementChild?.textContent).toBe('+50%')
	const chart = rows[0].querySelector('svg')!
	act(() => {
		chart.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
	})
	expect([rows[0], rows[1]].map((row) => row.querySelector('strong')?.textContent)).toEqual([
		'25',
		'35',
	])
	act(() => {
		chart.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
	})
	expect(onSelect).toHaveBeenCalledWith('30')
	const detail = document.querySelector('[role="dialog"] .trend-detail')!
	expect(container.querySelector('.trend-detail')).toBeNull()
	expect(detail.querySelector('a[href*="/compare/"]')?.getAttribute('href')).toBe(
		'https://github.com/tldraw/tldraw/compare/' + other!.revision + '..' + active.revision
	)
	act(() => {
		detail
			.querySelector('svg[role="slider"]')!
			.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
	})
	expect(detail.querySelector('.series-key')?.textContent).toContain('Preview · 2026-01-30')
	const month = Array.from(detail.querySelectorAll('button')).find(
		(b) => b.textContent === '30 days ago'
	)!
	act(() => month.click())
	expect(onCompare).toHaveBeenCalledWith('1')
	act(() => detail.querySelector<HTMLButtonElement>('[aria-label="Close chart"]')!.click())
	expect(document.querySelector('[role="dialog"]')).toBeNull()
	act(() => rows[0].querySelector('button')!.click())
	expect(document.querySelector('[role="dialog"]')).toBeTruthy()
	act(() => {
		document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
	})
	expect(document.querySelector('[role="dialog"]')).toBeNull()
})

it('shows the spread and only navigates measured SDK cases, keeping differently scaled sizes visible', () => {
	function micro(day: number, small?: number): MicroRun {
		const { results: _, budget: __, ...info } = run(day)
		const op = (value: number) => ({ time: { value, mad: 5 }, operationsPerSample: 1 })
		return {
			...info,
			localChanges: false,
			operations: {
				...(small !== undefined && { 'editor / read / 10 shapes': op(small) }),
				'editor / read / 1000 shapes': op(500000),
			},
		}
	}
	const runs = [micro(4, 120), micro(3), micro(2, 110), { ...micro(1, 100), chrome: '111' }]
	const charts = microCharts(microGroups(runs).get('editor')!, runs, 'time')
	const onSelect = vi.fn()
	act(() =>
		root.render(
			<MicroTrends
				active={runs[0]}
				other={runs[2]}
				timeline={runs}
				runs={runs}
				onSelect={onSelect}
				onCompare={vi.fn()}
				label={(r) => r.id}
				charts={charts}
				measure="time"
				choices={[]}
			/>
		)
	)
	const chart = container.querySelector('svg[role="slider"]')!
	expect(chart.getAttribute('aria-valuemax')).toBe('3')
	expect(chart.querySelector('polygon')).toBeTruthy()
	expect(chart.querySelector('polyline')!.getAttribute('points')!.split(' ')).toHaveLength(2)
	act(() => {
		chart.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
	})
	act(() => {
		chart.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
	})
	expect(onSelect).toHaveBeenCalledWith('2')
	expect(document.querySelector('[role="dialog"] h3')?.textContent).toContain('Log scale')
})

it('uses elapsed time for scrubbing and keeps a single measurement visible without a baseline', () => {
	const runs = [run(31, 30), run(30, 25), run(1, 10)]
	const onSelect = vi.fn()
	function render(timeline: Run[]) {
		act(() =>
			root.render(
				<Charts
					timeline={timeline}
					runs={timeline}
					active={timeline[0]}
					onCompare={vi.fn()}
					onSelect={onSelect}
					choices={[]}
					label={(r) => r.id}
					historyView
					scenario="pan"
					size={3500}
				/>
			)
		)
	}
	render(runs)
	const chart = container.querySelector<SVGSVGElement>('svg[role="slider"]')!
	vi.spyOn(chart, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 448, 32))
	act(() => {
		chart.dispatchEvent(new MouseEvent('pointermove', { clientX: 170, bubbles: true }))
	})
	expect(container.querySelector('.current-run span')?.textContent).toBe('Preview')
	expect(container.querySelector('.history-row strong')?.textContent).toBe('10')
	act(() => {
		chart.dispatchEvent(new MouseEvent('click', { clientX: 170, bubbles: true }))
	})
	expect(onSelect).toHaveBeenCalledWith('1')
	render([runs[0]])
	expect(chart.querySelector('polyline')).toBeNull()
	expect(chart.querySelector('circle')?.getAttribute('cx')).toBe('224')
	expect(document.querySelector('a[href*="/compare/"]')).toBeNull()
})
