import { useCallback, useState } from 'react'
import type { BenchmarkRun } from '../../../../../internal/shared/perf'
import { chartDate } from './data'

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

export function useTrendAxis(ordered: BenchmarkRun[], mode: 'overview' | 'detail') {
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

	return { measurePlot, width, left, right, start, span, x, ticks }
}
