import { useEffect, useState } from 'react'
import type { MicroDetails, MicroMetric, MicroRun } from '../../../../../internal/shared/perf'
import { fetchJson, fmt } from './data'
import { capitalize, formatValue, microChange, reading, summary, type Chart } from './micro-data'
import { Table } from './results'

interface Case {
	key: string
	chart: Chart
	size?: number
}

function MicroTable({
	headers,
	cases,
	values,
}: {
	headers: string[]
	cases: Case[]
	values(row: Case): string[]
}) {
	const sized = cases.some((c) => c.size)
	const noun = cases.flatMap((c) => c.chart.lines).find((l) => l.size)?.noun ?? 'shape'
	return (
		<Table
			headers={['Operation', ...(sized ? [capitalize(noun) + 's'] : []), 'Unit', ...headers]}
			rows={cases.map((row) => ({
				key: row.key,
				cells: [
					row.chart.name,
					...(sized ? [row.size ? fmt(row.size) : '—'] : []),
					row.chart.unit,
					...values(row),
				],
			}))}
		/>
	)
}

const cache = new Map<string, Promise<MicroDetails>>()
function load(active: MicroRun) {
	const cached = cache.get(active.id)
	if (cached) return cached
	const request = fetchJson('runs/' + active.id + '.json')
		.then((data: MicroDetails) => {
			function validate(values: number[] | undefined) {
				if (
					!Array.isArray(values) ||
					values.length !== active.repetitions ||
					!values.every(Number.isFinite)
				)
					throw Error('Invalid samples')
			}
			for (const [key, result] of Object.entries(active.operations)) {
				validate(data[key]?.time)
				if (result.allocated) {
					validate(data[key].allocated)
					validate(data[key].heap)
				}
			}
			return data
		})
		.catch((error) => {
			cache.delete(active.id)
			throw error
		})
	cache.set(active.id, request)
	return request
}

function Samples({
	active,
	measure,
	cases,
}: {
	active: MicroRun
	measure: MicroMetric
	cases: Case[]
}) {
	const [samples, setSamples] = useState<MicroDetails | null>()
	useEffect(() => {
		let current = true
		load(active).then(
			(data) => current && setSamples(data),
			() => current && setSamples(null)
		)
		return () => {
			current = false
		}
	}, [active])
	if (!samples)
		return (
			<p role="status">
				{samples === null
					? 'Could not load measurements. Close and reopen to retry.'
					: 'Loading measurements…'}
			</p>
		)
	const timing = measure === 'time'
	const repetitions = Array.from({ length: active.repetitions }, (_, i) => 'Sample ' + (i + 1))
	const headers = [
		'Ops per sample',
		...(timing ? ['Median timed ms per sample'] : []),
		...repetitions,
	]
	return (
		<MicroTable
			cases={cases}
			headers={headers}
			values={({ key, chart }) => {
				const values = samples[key]?.[measure]
				const op = active.operations[key]
				const count =
					op &&
					(timing
						? op.operationsPerSample
						: (op.memoryOperationsPerSample ?? op.operationsPerSample))
				return [
					count && values ? fmt(count) : '—',
					...(timing ? [op ? fmt((op.time.value * op.operationsPerSample) / 1e6) : '—'] : []),
					...repetitions.map((_, i) => formatValue(values?.[i], chart)),
				]
			}}
		/>
	)
}

export function MicroMeasurements({
	active,
	other,
	measure,
	charts,
}: {
	active: MicroRun
	other?: MicroRun
	measure: MicroMetric
	charts: Chart[]
}) {
	const [expanded, setExpanded] = useState(false)
	const cases = charts.flatMap((chart) =>
		chart.lines.map(({ key, size }) => ({ key, size, chart }))
	)
	function value(run: MicroRun, { key, chart }: Case) {
		const number = formatValue(reading(run, key, measure), chart)
		const stat = summary(run, key, measure)
		return stat ? number + ' ± ' + formatValue(stat.mad, chart) : number
	}
	return (
		<>
			<MicroTable
				cases={cases}
				headers={other ? ['Reference', 'Selected', 'Change'] : ['Median ± MAD']}
				values={(row) =>
					other
						? [
								value(other, row),
								value(active, row),
								microChange(active, other, row.key, measure, row.chart).full,
							]
						: [value(active, row)]
				}
			/>
			<details onToggle={(e) => setExpanded(e.currentTarget.open)}>
				<summary>Individual measurements</summary>
				{expanded && <Samples key={active.id} {...{ active, measure, cases }} />}
			</details>
		</>
	)
}
