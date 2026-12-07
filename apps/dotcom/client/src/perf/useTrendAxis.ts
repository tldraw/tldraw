import { useCallback, useState, type MouseEvent } from 'react'
import type { BenchmarkRun } from '../../../../../internal/shared/perf'
import { chartDate } from './data'

const day = 86400000

export function useTrendAxis<T extends BenchmarkRun>(ordered: T[]) {
	const [width, setWidth] = useState(448)
	// A fixed viewBox would enlarge the labels and markers on wide screens.
	const measurePlot = useCallback((svg: SVGSVGElement) => {
		const observer = new ResizeObserver(([entry]) => {
			setWidth(Math.max(350, Math.round(entry.contentRect.width / 1.2)))
		})
		observer.observe(svg)
		return () => observer.disconnect()
	}, [])

	const left = 54
	const right = width - 24
	const start = Date.parse(chartDate(ordered[0]))
	const span = Date.parse(chartDate(ordered[ordered.length - 1])) - start
	const x = (r: T) =>
		span ? left + ((right - left) * (Date.parse(chartDate(r)) - start)) / span : (left + right) / 2

	function nearest(e: MouseEvent<SVGSVGElement>) {
		const box = e.currentTarget.getBoundingClientRect()
		const at = ((e.clientX - box.left) * width) / box.width
		return ordered.reduce((best, r) => (Math.abs(x(r) - at) < Math.abs(x(best) - at) ? r : best))
	}

	const ticks = !span
		? [0.5]
		: ordered.length === 2 || (span >= day && span < 2 * day)
			? [0, 1]
			: width >= 660 && span >= 4 * day
				? [0, 0.25, 0.5, 0.75, 1]
				: [0, 0.5, 1]

	return { measurePlot, viewBox: `0 0 ${width} 178`, left, right, start, span, x, nearest, ticks }
}
