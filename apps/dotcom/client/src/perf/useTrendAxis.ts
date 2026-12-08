import { useCallback, useState, type KeyboardEvent, type MouseEvent } from 'react'
import type { BenchmarkRun } from '../../../../../internal/shared/perf'
import { chartDate } from './data'
import type { TrendGroup, TrendRow } from './Trends'

const day = 86400000
export function tick(time: number, span: number) {
	const iso = new Date(time).toISOString()
	if (span < day) return iso.slice(11, span < 120000 ? 19 : 16)
	return new Date(time).toLocaleDateString('en-US', {
		month: 'short',
		day: 'numeric',
		timeZone: 'UTC',
		year: span > 300 * day ? 'numeric' : undefined,
	})
}

export function useTrendAxis<T extends BenchmarkRun>(
	ordered: T[],
	mode: 'overview' | 'detail',
	active: T,
	label: (run: T) => string
) {
	const [hover, setHover] = useState<T | null>(null)
	const hovered = hover && ordered.includes(hover) ? hover : null
	const current = hovered ?? active
	const [width, setWidth] = useState(448)
	// A fixed viewBox would enlarge the labels and markers on wide screens.
	const measurePlot = useCallback((svg: SVGSVGElement) => {
		const observer = new ResizeObserver(([entry]) => {
			setWidth(Math.max(1, Math.round(entry.contentRect.width)))
		})
		observer.observe(svg)
		return () => observer.disconnect()
	}, [])

	const left = mode === 'detail' ? 64 : 5
	const right = width - (mode === 'detail' ? 12 : 5)
	const start = Date.parse(chartDate(ordered[0]))
	const span = Date.parse(chartDate(ordered[ordered.length - 1])) - start
	const x = useCallback(
		(r: BenchmarkRun) =>
			span
				? left + ((right - left) * (Date.parse(chartDate(r)) - start)) / span
				: (left + right) / 2,
		[left, right, start, span]
	)
	const ticks =
		!span || width < 145
			? [0.5]
			: ordered.length === 2 || (span >= day && span < 2 * day) || width < 360
				? [0, 1]
				: width >= 660 && span >= 4 * day
					? [0, 0.25, 0.5, 0.75, 1]
					: [0, 0.5, 1]

	function interaction(group: TrendGroup<T>, row: TrendRow<T>, onCompare: (id: string) => void) {
		const detail = mode === 'detail'
		const lines = detail ? group.lines : [row.line]
		const samples = detail
			? ordered.filter((run) => lines.some((line) => line.value(run) !== undefined))
			: row.samples
		if (!samples.length) return {}
		const nearest = (position: number) =>
			samples.reduce((best, r) =>
				Math.abs(x(r) - position) < Math.abs(x(best) - position) ? r : best
			)
		const at = (e: MouseEvent<SVGSVGElement>) => {
			const box = e.currentTarget.getBoundingClientRect()
			return nearest(((e.clientX - box.left) * width) / box.width)
		}
		const run = samples.includes(current) ? current : nearest(x(current))
		const index = samples.indexOf(run)
		function setReference(r: T) {
			setHover(detail ? r : null)
			if (r.id !== active.id) onCompare(r.id)
		}
		return {
			role: 'slider',
			tabIndex: 0,
			'aria-label': detail
				? group.name
				: [group.name, row.line.label, group.unit].filter(Boolean).join(' · '),
			'aria-valuemin': 1,
			'aria-valuemax': samples.length,
			'aria-valuenow': index + 1,
			'aria-valuetext': [
				label(run),
				...lines.map((line) => {
					const v = line.value(run)
					return [line.label, v === undefined ? 'Unmeasured' : group.format(v), group.unit]
						.filter(Boolean)
						.join(' ')
				}),
			].join(', '),
			onPointerMove: (e: MouseEvent<SVGSVGElement>) => setHover(at(e)),
			onPointerLeave: () => setHover(null),
			onBlur: () => setHover(null),
			onClick: (e: MouseEvent<SVGSVGElement>) => setReference(at(e)),
			onKeyDown: (e: KeyboardEvent<SVGSVGElement>) => {
				if (e.key === 'Enter' || e.key === ' ') {
					e.preventDefault()
					setReference(run)
					return
				}
				const next: Record<string, number> = {
					ArrowLeft: index - 1,
					ArrowDown: index - 1,
					ArrowRight: index + 1,
					ArrowUp: index + 1,
					Home: 0,
					End: samples.length - 1,
				}
				if (Object.hasOwn(next, e.key)) {
					e.preventDefault()
					setHover(samples[Math.max(0, Math.min(samples.length - 1, next[e.key]))])
				}
			},
		}
	}

	return { measurePlot, left, right, start, span, x, ticks, current, hovered, interaction }
}
