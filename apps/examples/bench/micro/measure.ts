export interface Measurement {
	operationsPerSample: number
	nsPerOperation: number[]
}

export function createBatch(expected: [number, number], operation: (input: 0 | 1) => number) {
	// Alternating inputs keeps writes from becoming no-ops. Consume both results so
	// a stale read on one input can't cancel out a wrong result on the other.
	return function batch(pairs: number, now?: () => number) {
		let a = 0
		let b = 0
		const start = now?.() ?? 0
		for (let i = 0; i < pairs; i++) {
			a += operation(0)
			b += operation(1)
		}
		const elapsed = now ? now() - start : 0
		if (a !== expected[0] * pairs || b !== expected[1] * pairs) {
			throw Error(`Expected ${expected}, got ${a / pairs},${b / pairs}`)
		}
		return elapsed
	}
}

export type Batch = ReturnType<typeof createBatch>

export interface SingleSample {
	operationsPerSample: number
	setup(): void
	run(): void
	check(): void
}

export function measure(
	repeat: number,
	batch: Batch | SingleSample,
	now = () => performance.now()
): Measurement {
	function time(count: number) {
		if (typeof batch === 'function') return batch(count, now)
		// Restore inputs outside each interval. Repeating a delete on the same
		// records would otherwise benchmark empty calls.
		let elapsed = 0
		for (let i = 0; i < count; i++) {
			batch.setup()
			const start = now()
			batch.run()
			elapsed += now() - start
			batch.check()
		}
		return elapsed
	}
	let count = 1
	function grow() {
		count *= 2
		if (count > 2 ** 26) throw Error('Could not calibrate the benchmark clock')
	}
	// V8 can get faster during warm-up. If it speeds up again during sampling,
	// restart the whole series at the larger count so every sample has equal weight.
	for (let i = 0; i < 5; i++) {
		while (time(count) < 10) grow()
	}
	for (;;) {
		const elapsed = Array.from({ length: repeat }, () => time(count))
		if (!elapsed.every(Number.isFinite)) throw Error('Invalid batch timing')
		if (elapsed.some((ms) => ms < 5)) {
			grow()
			continue
		}
		const operationsPerSample =
			count * (typeof batch === 'function' ? 2 : batch.operationsPerSample)
		return {
			operationsPerSample,
			nsPerOperation: elapsed.map((ms) => (ms * 1e6) / operationsPerSample),
		}
	}
}
