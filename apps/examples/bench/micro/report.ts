import { median } from '../report'
import type { Measurement } from './measure'

export interface MemoryMeasurement {
	operationsPerSample?: number
	samplingInterval: number
	samples: { allocatedBytes: number; heapBefore: number; heapAfter: number }[]
}

export interface MicroReport {
	kind: 'micro'
	version: 1
	measuredAt: string
	revision: string
	dirty: boolean
	environment: {
		cpu: string
		os: string
		chrome?: string
		node?: string
		machineId?: string
		cores?: number
		memory?: number
		viewport?: string
	}
	cases: Record<string, Measurement & { memory?: MemoryMeasurement }>
}

export function parseReport(json: string): MicroReport {
	return validateReport(JSON.parse(json))
}

export function validateReport(value: unknown): MicroReport {
	const report = value as MicroReport
	if (
		report?.kind !== 'micro' ||
		report.version !== 1 ||
		typeof report.revision !== 'string' ||
		typeof report.dirty !== 'boolean' ||
		!Number.isFinite(Date.parse(report.measuredAt)) ||
		!report.environment ||
		!Object.keys(report.cases ?? {}).length
	)
		throw Error('Expected a version 1 microbenchmark report')
	const { node, chrome } = report.environment
	const runtime = node ?? chrome
	if (
		typeof runtime !== 'string' ||
		!runtime.trim() ||
		(node !== undefined && chrome !== undefined)
	)
		throw Error('Expected one Node or Chrome version')
	for (const [name, { operationsPerSample, nsPerOperation, memory }] of Object.entries(
		report.cases
	)) {
		if (
			!Number.isSafeInteger(operationsPerSample) ||
			operationsPerSample <= 0 ||
			!Array.isArray(nsPerOperation) ||
			!nsPerOperation.length ||
			nsPerOperation.some((n) => !Number.isFinite(n) || n <= 0)
		)
			throw Error('Invalid samples for ' + name)
		if (
			memory !== undefined &&
			((memory?.operationsPerSample !== undefined &&
				(!Number.isSafeInteger(memory.operationsPerSample) || memory.operationsPerSample < 1)) ||
				!Number.isSafeInteger(memory?.samplingInterval) ||
				memory.samplingInterval <= 0 ||
				!Array.isArray(memory.samples) ||
				!memory.samples.length ||
				memory.samples.some(
					(s) =>
						![s?.allocatedBytes, s?.heapBefore, s?.heapAfter].every(
							(n) => Number.isSafeInteger(n) && n >= 0
						)
				))
		)
			throw Error('Invalid memory samples for ' + name)
	}
	return report
}

export function memorySamples(result: MicroReport['cases'][string]) {
	if (!result.memory) return
	const { samples, operationsPerSample = result.operationsPerSample } = result.memory
	return {
		allocated: samples.map((s) => s.allocatedBytes / operationsPerSample),
		heap: samples.map((s) => (s.heapAfter - s.heapBefore) / operationsPerSample),
	}
}

function memoryStats(result: MicroReport['cases'][string] | undefined) {
	const samples = result && memorySamples(result)
	if (!samples) return
	return {
		allocated: stats(samples.allocated),
		heap: stats(samples.heap),
		samples: samples.heap.length,
	}
}

export function memoryRows(current: MicroReport, reference?: MicroReport) {
	return Object.entries(current.cases).flatMap(([operation, result]) => {
		const currentStats = memoryStats(result)
		if (!currentStats) return []
		const { allocated, heap, samples } = currentStats
		const row = {
			operation,
			'est. allocated B/op': allocated.value.toFixed(1),
			'allocation MAD': allocated.mad.toFixed(1),
			'post-GC Δ B/op': heap.value.toFixed(2),
			'heap MAD': heap.mad.toFixed(2),
			samples,
		}
		if (!reference) return [row]
		const base = memoryStats(reference.cases[operation])
		if (!base) return [{ ...row, 'allocation change': 'no reference' }]
		return [
			{
				...row,
				'ref. allocated B/op': base.allocated.value.toFixed(1),
				'allocation change':
					base.allocated.value && allocated.value
						? ((allocated.value / base.allocated.value - 1) * 100).toFixed(1) + '%'
						: 'n/a',
				'ref. post-GC Δ B/op': base.heap.value.toFixed(2),
			},
		]
	})
}

export function stats(samples: number[]) {
	const value = median(samples)
	return { value, mad: median(samples.map((n) => Math.abs(n - value))) }
}

export function rows(current: MicroReport, reference?: MicroReport) {
	const results = Object.entries(current.cases).map(([name, { nsPerOperation }]) => {
		const { value, mad } = stats(nsPerOperation)
		const row = {
			operation: name,
			'median ns/op': value.toFixed(1),
			'ops/sample': current.cases[name].operationsPerSample,
			'ms/sample': ((value * current.cases[name].operationsPerSample) / 1e6).toFixed(2),
			'MAD ns/op': mad.toFixed(1),
			samples: nsPerOperation.length,
		}
		if (!reference) return row
		const previous = reference.cases[name]
		if (!previous) return { ...row, change: 'no reference' }
		const base = stats(previous.nsPerOperation)
		return {
			...row,
			'reference ns/op': base.value.toFixed(1),
			'reference MAD': base.mad.toFixed(1),
			change: ((value / base.value - 1) * 100).toFixed(1) + '%',
		}
	})
	if (reference && !results.some((row) => row.operation in reference.cases))
		throw Error('No matching microbenchmarks')
	return results
}
