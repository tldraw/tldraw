import { computed, react, transaction } from '@tldraw/state'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AtomMap } from './AtomMap'

// Tests for SPEC.md §22 (AtomMap).
// Rule IDs like [AM1] in test names refer to that document.

describe('AtomMap', () => {
	let cleanupFns: (() => void)[] = []
	afterEach(() => {
		for (const fn of cleanupFns) {
			fn()
		}
		cleanupFns = []
	})

	function testReactor(name: string, fn: () => any) {
		const cb = vi.fn(fn)
		const cleanup = react(name, cb)
		cleanupFns.push(() => cleanup())
		return cb
	}

	describe('get', () => {
		it('[AM1] invalidates a value first read inside a transaction that rolls back', () => {
			const map = new AtomMap<string, number>('test')
			const value = computed('value', () => map.get('a'))
			transaction((abort) => {
				map.set('a', 1)
				expect(value.get()).toBe(1)
				abort()
			})
			expect(value.get()).toBeUndefined()
			map.set('a', 2)
			expect(value.get()).toBe(2)
		})

		it('[AM3] returns the value or undefined', () => {
			const map = new AtomMap('test')
			expect(map.get('a')).toBe(undefined)

			map.set('a', 1)
			expect(map.get('a')).toBe(1)

			map.delete('a')
			expect(map.get('a')).toBe(undefined)
		})

		it('[AM1] [AM2] reacts to creating, updating, and deleting the read key', () => {
			const map = new AtomMap('test', [['a', 1]])
			const reactor = testReactor('test', () => map.get('b'))
			expect(reactor).toHaveBeenCalledTimes(1)
			expect(reactor).toHaveLastReturnedWith(undefined)

			map.set('b', 2)
			expect(reactor).toHaveBeenCalledTimes(2)
			expect(reactor).toHaveLastReturnedWith(2)

			map.set('b', 3)
			expect(reactor).toHaveBeenCalledTimes(3)
			expect(reactor).toHaveLastReturnedWith(3)

			map.delete('b')
			expect(reactor).toHaveBeenCalledTimes(4)
			expect(reactor).toHaveLastReturnedWith(undefined)
		})

		it('[AM1] does not react to changes in other keys', () => {
			const map = new AtomMap('test', [['a', 1]])
			const aReactor = testReactor('a-reactor', () => map.get('a'))
			expect(aReactor).toHaveBeenCalledTimes(1)

			// setting, updating, and deleting other keys does not trigger a reaction
			map.set('b', 1)
			map.set('c', 2)
			map.set('b', 3)
			map.set('c', 4)
			map.delete('b')
			map.delete('c')
			expect(aReactor).toHaveBeenCalledTimes(1)

			// but setting the watched key does
			map.set('a', 5)
			expect(aReactor).toHaveBeenCalledTimes(2)
		})
	})

	describe('has', () => {
		it('[AM3] reports whether the key has a value', () => {
			const map = new AtomMap('test')
			expect(map.has('a')).toBe(false)

			map.set('a', 1)
			expect(map.has('a')).toBe(true)

			map.delete('a')
			expect(map.has('a')).toBe(false)
		})

		it('[AM1] [AM2] reacts to creating, updating, and deleting the checked key', () => {
			const map = new AtomMap('test')
			const reactor = testReactor('test', () => map.has('a'))
			expect(reactor).toHaveBeenCalledTimes(1)
			expect(reactor).toHaveLastReturnedWith(false)

			map.set('a', 1)
			expect(reactor).toHaveBeenCalledTimes(2)
			expect(reactor).toHaveLastReturnedWith(true)

			map.set('a', 2)
			expect(reactor).toHaveBeenCalledTimes(3) // setting a value triggers a reaction
			expect(reactor).toHaveLastReturnedWith(true)

			map.delete('a')
			expect(reactor).toHaveBeenCalledTimes(4)
			expect(reactor).toHaveLastReturnedWith(false)

			map.set('a', 2)
			expect(reactor).toHaveBeenCalledTimes(5) // reinstating a previously deleted key works
			expect(reactor).toHaveLastReturnedWith(true)
		})

		it('[AM1] does not react to changes in other keys', () => {
			const map = new AtomMap('test', [['a', 1]])
			const aReactor = testReactor('a-reactor', () => map.has('a'))
			expect(aReactor).toHaveBeenCalledTimes(1)

			map.set('b', 1)
			map.set('c', 2)
			map.set('b', 3)
			map.set('c', 4)
			map.delete('b')
			map.delete('c')
			expect(aReactor).toHaveBeenCalledTimes(1)

			map.set('a', 5)
			expect(aReactor).toHaveBeenCalledTimes(2)
		})
	})

	describe('set and update', () => {
		it('[AM3] set adds or updates and returns the map', () => {
			const map = new AtomMap('test')
			expect(map.set('a', 1)).toBe(map)
			expect(map.get('a')).toBe(1)
			map.set('a', 2)
			expect(map.get('a')).toBe(2)
		})

		it('[AM3] update replaces an existing value', () => {
			const map = new AtomMap('test', [['count', 5]])
			map.update('count', (n) => n + 1)
			expect(map.get('count')).toBe(6)
		})

		it('[AM3] update throws for a missing key', () => {
			const map = new AtomMap<string, number>('test')
			expect(() => map.update('missing', (n) => n + 1)).toThrow('AtomMap: key missing not found')
		})
	})

	describe('getOrInsert and getOrInsertComputed', () => {
		it('[AM9] returns the existing value for a present key', () => {
			const map = new AtomMap('test', [['a', 1]])
			expect(map.getOrInsert('a', 2)).toBe(1)
			expect(map.getOrInsertComputed('a', () => 3)).toBe(1)
			expect(map.get('a')).toBe(1)
		})

		it('[AM9] inserts and returns the new value for an absent key', () => {
			const map = new AtomMap<string, number>('test')
			expect(map.getOrInsert('a', 1)).toBe(1)
			expect(map.get('a')).toBe(1)

			expect(map.getOrInsertComputed('b', (key) => key.length)).toBe(1)
			expect(map.get('b')).toBe(1)
		})

		it('[AM9] only runs the callback when the key is absent', () => {
			const map = new AtomMap<string, number>('test')
			const callback = vi.fn(() => 1)

			map.getOrInsertComputed('a', callback)
			expect(callback).toHaveBeenCalledTimes(1)

			map.getOrInsertComputed('a', callback)
			expect(callback).toHaveBeenCalledTimes(1)
		})

		it('[AM9] reacts to a later insert of a key that was absent', () => {
			const map = new AtomMap<string, number>('test')
			const cb = testReactor('getOrInsert', () => map.get('a'))
			expect(cb).toHaveBeenCalledTimes(1)

			map.getOrInsert('a', 1)
			expect(cb).toHaveBeenCalledTimes(2)
		})
	})

	describe('delete', () => {
		it('[AM4] deletes values and returns whether the key existed', () => {
			const map = new AtomMap('test')
			expect(map.delete('a')).toBe(false)

			map.set('a', 1)
			expect(map.delete('a')).toBe(true)
			expect(map.has('a')).toBe(false)
			expect(map.delete('a')).toBe(false)
		})
	})

	describe('deleteMany', () => {
		it('[AM4] deletes multiple values at once', () => {
			const map = new AtomMap('test', [
				['a', 1],
				['b', 2],
				['c', 3],
				['d', 4],
			])
			expect(map.size).toBe(4)

			const deleted = map.deleteMany(['a', 'missing', 'c', 'nonexistent'])
			expect(deleted).toEqual([
				['a', 1],
				['c', 3],
			])
			expect(map.size).toBe(2)
			expect(map.has('a')).toBe(false)
			expect(map.has('b')).toBe(true)
			expect(map.has('c')).toBe(false)
			expect(map.has('d')).toBe(true)
			expect(Object.fromEntries(map.entries())).toEqual({
				b: 2,
				d: 4,
			})
		})

		it('[AM4] triggers a single reaction for multiple deletions', () => {
			const map = new AtomMap('test', [
				['a', 1],
				['b', 2],
				['c', 3],
			])

			const sizeReactor = testReactor('size', () => map.size)
			const entriesReactor = testReactor('entries', () => Array.from(map.entries()))
			const aValueReactor = testReactor('a-value', () => map.get('a'))
			const bValueReactor = testReactor('b-value', () => map.get('b'))

			expect(sizeReactor).toHaveBeenCalledTimes(1)
			expect(entriesReactor).toHaveBeenCalledTimes(1)
			expect(aValueReactor).toHaveBeenCalledTimes(1)
			expect(bValueReactor).toHaveBeenCalledTimes(1)

			map.deleteMany(['a', 'b'])

			expect(sizeReactor).toHaveBeenCalledTimes(2)
			expect(sizeReactor).toHaveLastReturnedWith(1)

			expect(entriesReactor).toHaveBeenCalledTimes(2)
			expect(entriesReactor).toHaveLastReturnedWith([['c', 3]])

			expect(aValueReactor).toHaveBeenCalledTimes(2)
			expect(aValueReactor).toHaveLastReturnedWith(undefined)

			expect(bValueReactor).toHaveBeenCalledTimes(2)
			expect(bValueReactor).toHaveLastReturnedWith(undefined)
		})

		it('[AM4] does nothing if no keys are provided', () => {
			const map = new AtomMap('test', [
				['a', 1],
				['b', 2],
			])
			const reactor = testReactor('test', () => map.size)
			expect(reactor).toHaveBeenCalledTimes(1)

			const deleted = map.deleteMany([])
			expect(deleted).toEqual([])
			expect(reactor).toHaveBeenCalledTimes(1)
			expect(map.size).toBe(2)
		})

		it('[AM4] does nothing if none of the keys exist', () => {
			const map = new AtomMap('test', [
				['a', 1],
				['b', 2],
			])
			const reactor = testReactor('test', () => map.size)
			expect(reactor).toHaveBeenCalledTimes(1)

			const deleted = map.deleteMany(['c', 'd'])
			expect(deleted).toEqual([])
			expect(reactor).toHaveBeenCalledTimes(1)
			expect(map.size).toBe(2)
		})

		it('[AM4] does not include entries that were already deleted', () => {
			const map = new AtomMap('test', [
				['a', 1],
				['b', 2],
			])
			map.delete('a')
			const deleted = map.deleteMany(['a', 'b'])
			expect(deleted).toEqual([['b', 2]])
		})

		it('[AM1] [AM4] does not trigger reactions for unaffected keys', () => {
			const map = new AtomMap('test', [
				['a', 1],
				['b', 2],
				['c', 3],
				['d', 4],
			])

			const aReactor = testReactor('a-reactor', () => map.get('a'))
			const bReactor = testReactor('b-reactor', () => map.get('b'))
			const cReactor = testReactor('c-reactor', () => map.get('c'))
			const dReactor = testReactor('d-reactor', () => map.get('d'))

			expect(aReactor).toHaveBeenCalledTimes(1)
			expect(bReactor).toHaveBeenCalledTimes(1)
			expect(cReactor).toHaveBeenCalledTimes(1)
			expect(dReactor).toHaveBeenCalledTimes(1)

			map.deleteMany(['b', 'd'])

			// a and c should not react
			expect(aReactor).toHaveBeenCalledTimes(1)
			expect(cReactor).toHaveBeenCalledTimes(1)

			// b and d should react
			expect(bReactor).toHaveBeenCalledTimes(2)
			expect(bReactor).toHaveLastReturnedWith(undefined)
			expect(dReactor).toHaveBeenCalledTimes(2)
			expect(dReactor).toHaveLastReturnedWith(undefined)
		})

		it('[AM4] does not capture the map', () => {
			const map = new AtomMap('test', [['a', 1]])
			const reactor = testReactor('remover', () => map.deleteMany(['a']))
			map.set('b', 2)
			expect(reactor).toHaveBeenCalledTimes(1)
		})
	})

	describe('clear', () => {
		it('[AM5] removes all values', () => {
			const map = new AtomMap('test', [
				['a', 1],
				['b', 2],
			])
			expect(map.size).toBe(2)
			map.clear()
			expect(map.size).toBe(0)
			expect(map.has('a')).toBe(false)
			expect(map.has('b')).toBe(false)
		})

		it('[AM5] triggers reactions', () => {
			const map = new AtomMap('test', [
				['a', 1],
				['b', 2],
			])
			const sizeReactor = testReactor('test', () => map.size)
			expect(sizeReactor).toHaveBeenCalledTimes(1)
			expect(sizeReactor).toHaveLastReturnedWith(2)

			map.clear()
			expect(sizeReactor).toHaveLastReturnedWith(0)
		})
	})

	describe('entries', () => {
		it('[AM6] iterates over key-value pairs, excluding deleted entries', () => {
			const map = new AtomMap('test', [
				['a', 1],
				['b', 2],
			])
			expect(Array.from(map.entries())).toEqual([
				['a', 1],
				['b', 2],
			])

			map.delete('a')
			expect(Array.from(map.entries())).toEqual([['b', 2]])
		})

		it('[AM6] reacts to changes', () => {
			const map = new AtomMap('test', [['a', 1]])
			const reactor = testReactor('test', () => Array.from(map.entries()))
			expect(reactor).toHaveBeenCalledTimes(1)
			expect(reactor).toHaveLastReturnedWith([['a', 1]])

			map.set('b', 2)
			expect(reactor).toHaveBeenCalledTimes(2)
			expect(reactor).toHaveLastReturnedWith([
				['a', 1],
				['b', 2],
			])

			map.delete('a')
			expect(reactor).toHaveBeenCalledTimes(3)
			expect(reactor).toHaveLastReturnedWith([['b', 2]])

			map.set('a', 3)
			expect(reactor).toHaveBeenCalledTimes(4)
			expect(reactor).toHaveLastReturnedWith([
				['b', 2],
				['a', 3],
			])
		})

		it('[AM6] iterating the map itself is the same as entries', () => {
			const map = new AtomMap('test', [
				['a', 1],
				['b', 2],
			])
			expect(Array.from(map)).toEqual(Array.from(map.entries()))
		})
	})

	describe('keys', () => {
		it('[AM6] iterates over keys, excluding deleted entries', () => {
			const map = new AtomMap('test', [
				['a', 1],
				['b', 2],
			])
			expect(Array.from(map.keys())).toEqual(['a', 'b'])

			map.delete('a')
			expect(Array.from(map.keys())).toEqual(['b'])
		})

		it('[AM6] reacts to changes', () => {
			const map = new AtomMap('test', [['a', 1]])
			const reactor = testReactor('test', () => Array.from(map.keys()))
			expect(reactor).toHaveBeenCalledTimes(1)
			expect(reactor).toHaveLastReturnedWith(['a'])

			map.set('b', 2)
			expect(reactor).toHaveBeenCalledTimes(2)
			expect(reactor).toHaveLastReturnedWith(['a', 'b'])

			map.delete('a')
			expect(reactor).toHaveBeenCalledTimes(3)
			expect(reactor).toHaveLastReturnedWith(['b'])

			map.set('a', 3)
			expect(reactor).toHaveBeenCalledTimes(4)
			expect(reactor).toHaveLastReturnedWith(['b', 'a'])
		})
	})

	describe('values', () => {
		it('[AM6] iterates over values, excluding deleted entries', () => {
			const map = new AtomMap('test', [
				['a', 1],
				['b', 2],
			])
			expect(Array.from(map.values())).toEqual([1, 2])

			map.delete('a')
			expect(Array.from(map.values())).toEqual([2])
		})

		it('[AM6] reacts to changes', () => {
			const map = new AtomMap('test', [['a', 1]])
			const reactor = testReactor('test', () => Array.from(map.values()))
			expect(reactor).toHaveBeenCalledTimes(1)
			expect(reactor).toHaveLastReturnedWith([1])

			map.set('b', 2)
			expect(reactor).toHaveBeenCalledTimes(2)
			expect(reactor).toHaveLastReturnedWith([1, 2])

			map.delete('a')
			expect(reactor).toHaveBeenCalledTimes(3)
			expect(reactor).toHaveLastReturnedWith([2])

			map.set('a', 3)
			expect(reactor).toHaveBeenCalledTimes(4)
			expect(reactor).toHaveLastReturnedWith([2, 3])
		})
	})

	describe('size', () => {
		it('[AM6] counts the live entries', () => {
			const map = new AtomMap('test')
			expect(map.size).toBe(0)

			map.set('a', 1)
			expect(map.size).toBe(1)

			map.set('b', 2)
			expect(map.size).toBe(2)

			map.delete('a')
			expect(map.size).toBe(1)

			map.clear()
			expect(map.size).toBe(0)
		})

		it('[AM6] reacts to changes', () => {
			const map = new AtomMap('test')
			const reactor = testReactor('test', () => map.size)
			expect(reactor).toHaveBeenCalledTimes(1)
			expect(reactor).toHaveLastReturnedWith(0)

			map.set('a', 1)
			expect(reactor).toHaveLastReturnedWith(1)

			expect(reactor).toHaveBeenCalledTimes(2)
			map.set('a', 2)
			expect(reactor).toHaveBeenCalledTimes(2) // updating keeps the same size
			expect(reactor).toHaveLastReturnedWith(1)

			map.delete('a')
			expect(reactor).toHaveLastReturnedWith(0)
		})
	})

	describe('forEach', () => {
		it('[AM6] preserves map order for a subset of keys even after reinserting a key with a hash collision', () => {
			const map = new AtomMap<string, number>('records')
			const keys = new Set(['Aa', 'BB', 'later', 'missing'])
			const check = () => {
				const visited: [string, number][] = []
				map.forEachSubset(keys, (value, key) => visited.push([key, value]))
				expect(visited).toEqual([...map].filter(([key]) => keys.has(key)))
			}

			// "Aa" and "BB" have the same string hash.
			map.set('BB', 1).set('Aa', 2)
			check()
			for (let i = 0; i < 100; i++) map.set(String(i), i)
			map.set('later', 3)
			check()
			map.delete('BB')
			check()
			map.set('BB', 4)
			check()
		})

		it('[AM6] visits the original keys in iterator order, skipping deletions and reading new values', () => {
			const map = new AtomMap<string, number>('test')
			for (let i = 0; i < 100; i++) map.set(String(i), i)
			map.set('Aa', 101).set('BB', 102)
			const expected = Array.from(map)
			const [, [remove], [update]] = expected
			const seen: [string, number][] = []
			map.forEach((value, key) => {
				if (!seen.length) {
					map.delete(remove)
					map.set(remove, -1)
					map.set(update, -2)
					map.set('new', -3)
				}
				seen.push([key, value])
			})
			expected[2][1] = -2
			expected.splice(1, 1)
			expect(seen).toEqual(expected)
		})

		it('[AM6] iterates over live entries', () => {
			const map = new AtomMap('test', [
				['a', 1],
				['b', 2],
			])
			map.delete('a')
			map.set('c', 3)

			const results: Array<[string, number]> = []
			map.forEach((value, key, theMap) => {
				expect(theMap).toBe(map)
				results.push([key, value])
			})
			expect(results).toEqual([
				['b', 2],
				['c', 3],
			])
		})

		it('[AM6] reacts to changes', () => {
			const map = new AtomMap('test', [['a', 1]])
			const reactor = testReactor('test', () => {
				const current: Array<[string, number]> = []
				map.forEach((value, key) => {
					current.push([key, value])
				})
				return current
			})
			expect(reactor).toHaveBeenCalledTimes(1)
			expect(reactor).toHaveLastReturnedWith([['a', 1]])

			map.set('b', 2)
			expect(reactor).toHaveBeenCalledTimes(2)

			map.delete('a')
			expect(reactor).toHaveBeenCalledTimes(3)
			expect(reactor).toHaveLastReturnedWith([['b', 2]])

			map.set('b', 3)
			expect(reactor).toHaveBeenCalledTimes(4)
			expect(reactor).toHaveLastReturnedWith([['b', 3]])
		})

		it('[AM6] calls forEach with the provided receiver', () => {
			const map = new AtomMap('test', [['a', 1]])
			const receiver = {}
			const seen: unknown[] = []
			map.forEach(function (this: unknown) {
				seen.push(this)
			}, receiver)
			expect(seen).toHaveLength(1)
			expect(seen[0]).toBe(receiver)
		})
	})

	describe('transaction rollbacks', () => {
		it('[AM7] rolls back additions', () => {
			const map = new AtomMap('test', [
				['a', 1],
				['b', 2],
			])
			transaction((rollback) => {
				map.set('c', 3)
				rollback()
			})
			expect(map.size).toBe(2)
			expect(map.has('c')).toBe(false)

			transaction(() => {
				map.set('c', 3)
			})
			expect(map.size).toBe(3)
			expect(map.get('c')).toBe(3)
		})

		it('[AM7] rolls back updates', () => {
			const map = new AtomMap('test', [
				['a', 1],
				['b', 2],
			])
			transaction((rollback) => {
				map.set('a', 3)
				map.set('b', 4)
				rollback()
			})
			expect(map.get('a')).toBe(1)
			expect(map.get('b')).toBe(2)

			transaction(() => {
				map.set('a', 3)
				map.set('b', 4)
			})
			expect(map.get('a')).toBe(3)
			expect(map.get('b')).toBe(4)
		})

		it('[AM7] rolls back deletions', () => {
			const map = new AtomMap('test', [
				['a', 1],
				['b', 2],
			])
			transaction((rollback) => {
				map.delete('a')
				rollback()
			})
			expect(map.has('a')).toBe(true)
			expect(map.size).toBe(2)

			transaction(() => {
				map.delete('a')
			})
			expect(map.has('a')).toBe(false)
			expect(map.size).toBe(1)
		})
	})

	it('[AM8] has the AtomMap string tag', () => {
		const map = new AtomMap('test')
		expect(Object.prototype.toString.call(map)).toBe('[object AtomMap]')
	})
})

describe('AtomMap: Map parity (AM)', () => {
	it('[AM6] an entry deleted before iteration reaches it is skipped, like Map', () => {
		const map = new AtomMap('test', [
			['a', 1],
			['b', 2],
			['c', 3],
		])
		const visited: string[] = []
		for (const [key] of map) {
			visited.push(key)
			if (key === visited[0]) {
				// delete the two keys we have not reached yet
				for (const other of ['a', 'b', 'c']) if (other !== key) map.delete(other)
			}
		}
		expect(visited).toHaveLength(1)
		expect(Array.from(map.keys())).toEqual(visited)

		const cleared = new AtomMap('test2', [
			['a', 1],
			['b', 2],
		])
		const seen: string[] = []
		for (const key of cleared.keys()) {
			seen.push(key)
			cleared.clear()
		}
		expect(seen).toHaveLength(1)
	})
})
