import type { MicroMetric, MicroRun } from '../../../../../internal/shared/perf'
import { fmt } from './data'
import {
	formatValue,
	microAxis,
	microChange,
	reading,
	sizeLabel,
	summary,
	type Chart,
} from './micro-data'
import { Trends, type HistoryProps, type TrendGroup } from './Trends'

export function MicroTrends({
	measure,
	charts,
	...props
}: HistoryProps<MicroRun> & {
	measure: MicroMetric
	charts: Chart[]
}) {
	const groups = charts.map(
		(chart): TrendGroup<MicroRun> => ({
			name: chart.name,
			unit: chart.unit,
			format: (value) => formatValue(value, measure),
			formatTick: (value) => {
				const n = value / chart.scale
				return n !== 0 && Math.abs(n) < 0.01 ? Number(n.toPrecision(3)).toExponential() : fmt(n)
			},
			axis: (values) => microAxis(values, measure, chart.scale),
			lines: chart.lines.map(({ key, size, noun, color }) => ({
				key,
				label: size ? sizeLabel(size, noun) : '',
				color,
				value: (run) => reading(run, key, measure),
				mad: (run) => summary(run, key, measure)?.mad,
				change: (run, reference) => microChange(run, reference, key, measure),
			})),
		})
	)
	return <Trends {...props} groups={groups} />
}
