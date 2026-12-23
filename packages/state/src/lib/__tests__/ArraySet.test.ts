import { ARRAY_SIZE_THRESHOLD, ArraySet } from '../ArraySet'

// Tests for SPEC.md §16 (ArraySet, internal).
// Rule IDs like [AS1] in test names refer to that document.

const get = <T>(set: ArraySet<T>) => {
	const s = new Set<T>()

	set.visit((i) => s.add(i))
	return s
}

describe(ArraySet, () => {
	it('[AS1][AS3] uses Set equality across promotions and ignores cleared slots', () => {
		const items = new ArraySet<number | undefined>()
		items.add(NaN)
		expect(items.add(NaN)).toBe(false)
		items.add(-0)
		expect(items.add(0)).toBe(false)
		expect(items.remove(NaN)).toBe(true)
		expect(items.remove(undefined)).toBe(false)
		expect(items.add(undefined)).toBe(true)
		expect(items.add(NaN)).toBe(true)
		for (let i = 1; i < ARRAY_SIZE_THRESHOLD; i++) items.add(i)
		expect(items.size()).toBe(ARRAY_SIZE_THRESHOLD + 2)
		expect(items.remove(NaN)).toBe(true)
		expect(items.remove(undefined)).toBe(true)
		expect(items.has(0)).toBe(true)
	})

	it('[AS2] returns the only member before and after each promotion', () => {
		const items = new ArraySet<number>()
		expect(items.getOnly()).toBeUndefined()
		items.add(0)
		expect(items.getOnly()).toBe(0)
		items.add(1)
		expect(items.getOnly()).toBeUndefined()
		items.remove(1)
		expect(items.getOnly()).toBe(0)
		for (let i = 1; i <= ARRAY_SIZE_THRESHOLD; i++) items.add(i)
		expect(items.getOnly()).toBeUndefined()
		for (let i = 0; i < ARRAY_SIZE_THRESHOLD; i++) items.remove(i)
		expect(items.getOnly()).toBe(ARRAY_SIZE_THRESHOLD)
		items.clear()
		expect(items.getOnly()).toBeUndefined()
	})

	it('[AS1] add and remove report whether they changed the set', () => {
		const as = new ArraySet<number>()

		expect(as.add(1)).toBe(true)
		expect(as.add(1)).toBe(false)
		expect(as.remove(1)).toBe(true)
		expect(as.remove(1)).toBe(false)

		// the same holds in set mode
		for (let i = 0; i < ARRAY_SIZE_THRESHOLD + 1; i++) {
			as.add(i)
		}
		expect(as.add(0)).toBe(false)
		expect(as.remove(0)).toBe(true)
		expect(as.remove(0)).toBe(false)
	})

	it('[AS2] has, size, isEmpty, visit, and iteration agree', () => {
		const as = new ArraySet<number>()

		expect(as.isEmpty).toBe(true)
		expect(as.size()).toBe(0)
		expect([...as]).toEqual([])

		as.add(1)
		as.add(2)
		as.add(3)

		expect(as.isEmpty).toBe(false)
		expect(as.size()).toBe(3)
		expect(as.has(2)).toBe(true)
		expect(as.has(4)).toBe(false)
		expect(new Set([...as])).toEqual(new Set([1, 2, 3]))
		expect(get(as)).toEqual(new Set([1, 2, 3]))

		as.clear()

		expect(as.isEmpty).toBe(true)
		expect(as.size()).toBe(0)
		expect(as.has(1)).toBe(false)
		expect([...as]).toEqual([])
	})

	it('[AS3] behaves identically across the array-to-set promotion boundary', () => {
		const as = new ArraySet<number>()
		const expected = new Set<number>()

		// fill exactly to the threshold (array mode)
		for (let i = 0; i < ARRAY_SIZE_THRESHOLD; i++) {
			expect(as.add(i)).toBe(true)
			expected.add(i)
		}
		expect(as.size()).toBe(ARRAY_SIZE_THRESHOLD)
		expect(get(as)).toEqual(expected)

		// one more promotes to set mode
		expect(as.add(ARRAY_SIZE_THRESHOLD)).toBe(true)
		expected.add(ARRAY_SIZE_THRESHOLD)

		expect(as.size()).toBe(ARRAY_SIZE_THRESHOLD + 1)
		expect(get(as)).toEqual(expected)
		expect(new Set([...as])).toEqual(expected)

		for (const value of expected) {
			expect(as.has(value)).toBe(true)
		}

		// removal works the same after promotion
		for (const value of expected) {
			expect(as.remove(value)).toBe(true)
		}
		expect(as.isEmpty).toBe(true)

		// clearing in set mode keeps working
		as.add(1)
		as.clear()
		expect(as.isEmpty).toBe(true)
		expect(as.add(1)).toBe(true)
	})

	it('[AS4] a fresh ArraySet answers every query as empty and survives remove and clear', () => {
		const as = new ArraySet<number>()

		expect(as.has(1)).toBe(false)
		expect(as.size()).toBe(0)
		expect(as.isEmpty).toBe(true)
		expect([...as]).toEqual([])
		expect(get(as)).toEqual(new Set())

		expect(as.remove(1)).toBe(false)
		as.clear()

		expect(as.isEmpty).toBe(true)
		expect(as.add(1)).toBe(true)
		expect(as.has(1)).toBe(true)
		expect(as.size()).toBe(1)
	})

	it('interleaves insertion, repeated removal and reinsertion in a small set', () => {
		const as = new ArraySet<number>()

		expect(as.isEmpty).toBe(true)

		as.add(3)
		as.add(5)
		as.add(8)
		as.add(9)

		expect(get(as)).toEqual(new Set([3, 5, 8, 9]))

		as.remove(8)

		expect(get(as)).toEqual(new Set([3, 5, 9]))

		as.add(10)

		expect(get(as)).toEqual(new Set([3, 5, 9, 10]))

		as.add(12)

		expect(get(as)).toEqual(new Set([3, 5, 9, 10, 12]))

		as.remove(5)
		as.remove(9)

		expect(get(as)).toEqual(new Set([3, 10, 12]))

		as.remove(9)

		expect(get(as)).toEqual(new Set([3, 10, 12]))

		as.add(123)
		as.add(234)

		expect(get(as)).toEqual(new Set([3, 10, 12, 123, 234]))

		expect(as.isEmpty).toBe(false)

		as.remove(123)
		as.remove(234)
		as.remove(3)
		as.remove(10)
		expect(as.isEmpty).toBe(false)
		as.remove(12)
		expect(as.isEmpty).toBe(true)
	})

	it('preserves all 100 entries through promotion and empties after removal', () => {
		const as = new ArraySet<number>()

		expect(as.isEmpty).toBe(true)
		for (let i = 0; i < 100; i++) {
			as.add(i)
		}

		expect(get(as)).toEqual(new Set(Array.from({ length: 100 }, (_, i) => i)))

		expect(as.isEmpty).toBe(false)
		for (let i = 0; i < 100; i++) {
			as.remove(i)
		}

		expect(get(as)).toEqual(new Set())
		expect(as.isEmpty).toBe(true)
	})
})

function rng(seed: number) {
	return () => {
		const x = Math.sin(seed++) * 10000
		return x - Math.floor(x)
	}
}

function runTest(seed: number) {
	const as = new ArraySet<number>()
	const s = new Set<number>()
	const r = rng(seed)

	// Enough candidates, and enough bias toward adds, that the set fills past the promotion
	// threshold rather than hovering below it in array mode forever.
	const nums = new Array(ARRAY_SIZE_THRESHOLD * 4).fill(0).map(() => Math.floor(r() * 100))

	for (let i = 0; i < 1000; i++) {
		const num = nums[Math.floor(r() * nums.length)]

		const choice = r()
		try {
			if (choice < 0.55) {
				expect(as.add(num)).toBe(!s.has(num))
				s.add(num)
			} else if (choice < 0.95) {
				expect(as.remove(num)).toBe(s.has(num))
				s.delete(num)
			} else {
				as.clear()
				s.clear()
			}

			expect(get(as)).toEqual(s)
			expect(new Set([...as])).toEqual(s)
			expect(as.size()).toBe(s.size)
			expect(as.isEmpty).toBe(s.size === 0)
			for (const n of nums) {
				expect(as.has(n)).toBe(s.has(n))
			}
		} catch (e) {
			console.error('Failed on iteration', i, 'with seed', seed)
			throw e
		}
	}
}

describe('fuzzing against a reference Set', () => {
	new Array(10).fill(0).forEach(() => {
		const seed = Math.floor(Math.random() * 1000000)
		it(`fuzz with seed ${seed}`, () => {
			runTest(seed)
		})
	})
})

describe('regression tests', () => {
	it('passes with seed 354923', () => {
		runTest(354923)
	})
})
