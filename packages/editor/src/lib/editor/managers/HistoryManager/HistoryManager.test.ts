import { transact, transaction } from '@tldraw/state'
import { BaseRecord, RecordId, Store, StoreSchema, createRecordType } from '@tldraw/store'
import { vi } from 'vitest'
import { TLHistoryBatchOptions } from '../../types/history-types'
import { HistoryManager } from './HistoryManager'

interface TestRecord extends BaseRecord<'test', TestRecordId> {
	value: number | string
}
type TestRecordId = RecordId<TestRecord>
const testSchema = StoreSchema.create<TestRecord, null>({
	test: createRecordType<TestRecord>('test', { scope: 'document' }),
})

const ids = {
	count: testSchema.types.test.createId('count'),
	name: testSchema.types.test.createId('name'),
	age: testSchema.types.test.createId('age'),
	a: testSchema.types.test.createId('a'),
	b: testSchema.types.test.createId('b'),
}

function createCounterHistoryManager() {
	const store = new Store({ schema: testSchema, props: null })
	store.put([
		testSchema.types.test.create({ id: ids.count, value: 0 }),
		testSchema.types.test.create({ id: ids.name, value: 'David' }),
		testSchema.types.test.create({ id: ids.age, value: 35 }),
	])

	const manager = new HistoryManager<TestRecord>({ store })

	function getCount() {
		return store.get(ids.count)!.value as number
	}
	function getName() {
		return store.get(ids.name)!.value as string
	}
	function getAge() {
		return store.get(ids.age)!.value as number
	}
	function _setCount(n: number) {
		store.update(ids.count, (c) => ({ ...c, value: n }))
	}
	function _setName(name: string) {
		store.update(ids.name, (c) => ({ ...c, value: name }))
	}
	function _setAge(age: number) {
		store.update(ids.age, (c) => ({ ...c, value: age }))
	}

	const increment = (n = 1) => {
		_setCount(getCount() + n)
	}

	const decrement = (n = 1) => {
		_setCount(getCount() - n)
	}

	const setName = (name = 'David') => {
		manager.batch(() => _setName(name), { history: 'ignore' })
	}

	const setAge = (age = 35) => {
		manager.batch(() => _setAge(age), { history: 'record-preserveRedoStack' })
	}

	const incrementTwice = () => {
		manager.batch(() => {
			increment()
			increment()
		})
	}

	return {
		increment,
		incrementTwice,
		decrement,
		setName,
		setAge,
		history: manager,
		getCount,
		getName,
		getAge,
	}
}

describe(HistoryManager, () => {
	let editor = createCounterHistoryManager()
	beforeEach(() => {
		editor = createCounterHistoryManager()
	})
	it('creates a serializable undo stack', () => {
		expect(editor.getCount()).toBe(0)
		editor.increment()
		editor.increment()
		editor.history._mark('stop at 2')
		editor.increment()
		editor.increment()
		editor.decrement()
		expect(editor.getCount()).toBe(3)

		const undos = editor.history.debug().undos
		const parsedUndos = JSON.parse(JSON.stringify(undos))
		expect(parsedUndos).toEqual(undos)

		editor.history.undo()

		expect(editor.getCount()).toBe(2)
	})

	it('allows undoing and redoing', () => {
		expect(editor.getCount()).toBe(0)
		editor.increment()
		editor.history._mark('stop at 1')
		editor.increment()
		editor.history._mark('stop at 2')
		editor.increment()
		editor.increment()
		editor.history._mark('stop at 4')
		editor.increment()
		editor.increment()
		editor.increment()
		expect(editor.getCount()).toBe(7)

		editor.history.undo()
		expect(editor.getCount()).toBe(4)
		editor.history.undo()
		expect(editor.getCount()).toBe(2)
		editor.history.undo()
		expect(editor.getCount()).toBe(1)
		editor.history.undo()
		expect(editor.getCount()).toBe(0)
		editor.history.undo()
		editor.history.undo()
		editor.history.undo()
		expect(editor.getCount()).toBe(0)

		editor.history.redo()
		expect(editor.getCount()).toBe(1)
		editor.history.redo()
		expect(editor.getCount()).toBe(2)
		editor.history.redo()
		expect(editor.getCount()).toBe(4)
		editor.history.redo()
		expect(editor.getCount()).toBe(7)
	})

	it('clears the redo stack if you execute commands, but not if you mark stopping points', () => {
		expect(editor.getCount()).toBe(0)
		editor.increment()
		editor.history._mark('stop at 1')
		editor.increment()
		editor.history._mark('stop at 2')
		editor.increment()
		editor.increment()
		editor.history._mark('stop at 4')
		editor.increment()
		editor.increment()
		editor.increment()
		expect(editor.getCount()).toBe(7)
		editor.history.undo()
		editor.history.undo()
		expect(editor.getCount()).toBe(2)
		editor.history._mark('wayward stopping point')
		editor.history.redo()
		editor.history.redo()
		expect(editor.getCount()).toBe(7)

		editor.history.undo()
		editor.history.undo()
		expect(editor.getCount()).toBe(2)
		editor.increment()
		expect(editor.getCount()).toBe(3)
		editor.history.redo()
		expect(editor.getCount()).toBe(3)
		editor.history.redo()
		expect(editor.getCount()).toBe(3)
	})

	// Callers mark before code that may change nothing, such as a shape util's double-click
	// handler (#11075), so an empty stopping point must not cost an extra undo or redo
	it('treats back-to-back stopping points as one on undo and redo', () => {
		editor.history._mark('stop at 0')
		editor.increment()
		editor.history._mark('nothing follows this mark')
		editor.history._mark('stop at 1')
		editor.increment()
		expect(editor.getCount()).toBe(2)

		editor.history.undo()
		expect(editor.getCount()).toBe(1)
		editor.history.undo()
		expect(editor.getCount()).toBe(0)

		editor.history.redo()
		expect(editor.getCount()).toBe(1)
		editor.history.redo()
		expect(editor.getCount()).toBe(2)
	})

	it('skips a trailing stopping point with no changes after it on undo', () => {
		editor.history._mark('stop at 0')
		editor.increment()
		editor.history._mark('nothing follows this mark')

		editor.history.undo()
		expect(editor.getCount()).toBe(0)
		editor.history.redo()
		expect(editor.getCount()).toBe(1)
	})

	it('allows squashing of commands', () => {
		editor.increment()

		editor.history._mark('stop at 1')
		expect(editor.getCount()).toBe(1)

		editor.increment(1)
		editor.increment(1)
		editor.increment(1)
		editor.increment(1)

		expect(editor.getCount()).toBe(5)

		expect(editor.history.getNumUndos()).toBe(3)
		editor.history.undo()
		expect(editor.getCount()).toBe(1)
		editor.history.redo()
		expect(editor.getCount()).toBe(5)
	})
	it('allows ignore commands that do not affect the stack', () => {
		editor.increment()
		editor.history._mark('stop at 1')
		editor.increment()
		editor.setName('wilbur')
		editor.increment()
		expect(editor.getCount()).toBe(3)
		expect(editor.getName()).toBe('wilbur')
		editor.history.undo()
		expect(editor.getCount()).toBe(1)
		expect(editor.getName()).toBe('wilbur')
	})

	it('allows inconsequential commands that do not clear the redo stack', () => {
		editor.increment()
		editor.history._mark('stop at 1')
		editor.increment()
		expect(editor.getCount()).toBe(2)
		editor.history.undo()
		expect(editor.getCount()).toBe(1)
		editor.history._mark('stop at age 35')
		editor.setAge(23)
		editor.history._mark('stop at age 23')
		expect(editor.getCount()).toBe(1)
		editor.history.redo()
		expect(editor.getCount()).toBe(2)
		expect(editor.getAge()).toBe(23)
		editor.history.undo()
		expect(editor.getCount()).toBe(1)
		expect(editor.getAge()).toBe(23)
		editor.history.undo()
		expect(editor.getCount()).toBe(1)
		expect(editor.getAge()).toBe(35)
		editor.history.undo()
		expect(editor.getCount()).toBe(0)
		expect(editor.getAge()).toBe(35)
	})

	it('does not allow new history entries to be pushed if a command invokes them while doing or undoing', () => {
		editor.incrementTwice()
		expect(editor.history.getNumUndos()).toBe(1)
		expect(editor.getCount()).toBe(2)
		editor.history.undo()
		expect(editor.getCount()).toBe(0)
		expect(editor.history.getNumUndos()).toBe(0)
	})

	it('does not allow new history entries to be pushed if a command invokes them while bailing', () => {
		editor.history._mark('0')
		editor.incrementTwice()
		editor.history._mark('2')
		editor.incrementTwice()
		editor.incrementTwice()
		expect(editor.history.getNumUndos()).toBe(4)
		expect(editor.getCount()).toBe(6)
		editor.history.bail()
		expect(editor.getCount()).toBe(2)
		expect(editor.history.getNumUndos()).toBe(2)
		editor.history.bailToMark('0')
		expect(editor.history.getNumUndos()).toBe(0)
		expect(editor.getCount()).toBe(0)
	})

	it('supports bailing to a particular mark', () => {
		editor.increment()
		editor.history._mark('1')
		editor.increment()
		editor.history._mark('2')
		editor.increment()
		editor.history._mark('3')
		editor.increment()

		expect(editor.getCount()).toBe(4)
		editor.history.bailToMark('2')
		expect(editor.getCount()).toBe(2)
	})
})

describe('history options', () => {
	let manager: HistoryManager<TestRecord>

	let getState: () => { a: number; b: number }
	let setA: (n: number, historyOptions?: TLHistoryBatchOptions) => any
	let setB: (n: number, historyOptions?: TLHistoryBatchOptions) => any

	beforeEach(() => {
		const store = new Store({ schema: testSchema, props: null })
		store.put([
			testSchema.types.test.create({ id: ids.a, value: 0 }),
			testSchema.types.test.create({ id: ids.b, value: 0 }),
		])

		manager = new HistoryManager<TestRecord>({ store })

		getState = () => {
			return { a: store.get(ids.a)!.value as number, b: store.get(ids.b)!.value as number }
		}

		setA = (n: number, historyOptions?: TLHistoryBatchOptions) => {
			manager.batch(() => store.update(ids.a, (s) => ({ ...s, value: n })), historyOptions)
		}

		setB = (n: number, historyOptions?: TLHistoryBatchOptions) => {
			manager.batch(() => store.update(ids.b, (s) => ({ ...s, value: n })), historyOptions)
		}
	})

	it('undos, redoes, separate marks', () => {
		manager._mark('')
		setA(1)
		manager._mark('')
		setB(1)
		manager._mark('')
		setB(2)

		expect(getState()).toMatchObject({ a: 1, b: 2 })

		manager.undo()

		expect(getState()).toMatchObject({ a: 1, b: 1 })

		manager.redo()

		expect(getState()).toMatchObject({ a: 1, b: 2 })
	})

	it('undos, redos, squashing', () => {
		manager._mark('')
		setA(1)
		manager._mark('')
		setB(1)
		manager._mark('')
		setB(2)
		setB(3)
		setB(4)

		expect(getState()).toMatchObject({ a: 1, b: 4 })

		manager.undo()

		expect(getState()).toMatchObject({ a: 1, b: 1 })

		manager.redo()

		expect(getState()).toMatchObject({ a: 1, b: 4 })
	})

	it('undos, redos, ignore', () => {
		manager._mark('')
		setA(1)
		manager._mark('')
		setB(1) // B 0->1
		manager._mark('')
		setB(2, { history: 'ignore' }) // B 0->2, but ignore

		expect(getState()).toMatchObject({ a: 1, b: 2 })

		manager.undo() // undoes B 2->0

		expect(getState()).toMatchObject({ a: 1, b: 0 })

		manager.redo() // redoes B 0->1, but not B 1-> 2

		expect(getState()).toMatchObject({ a: 1, b: 1 }) // no change, b 1->2 was ignore
	})

	it('squashing, undos, redos', () => {
		manager._mark('')
		setA(1)
		manager._mark('')
		setB(1)
		setB(2) // squashes with the previous command
		setB(3) // squashes with the previous command

		expect(getState()).toMatchObject({ a: 1, b: 3 })

		manager.undo()

		expect(getState()).toMatchObject({ a: 1, b: 0 })

		manager.redo()

		expect(getState()).toMatchObject({ a: 1, b: 3 })
	})

	it('squashing, undos, redos, ignore', () => {
		manager._mark('')
		setA(1)
		manager._mark('')
		setB(1)
		setB(2) // squashes with the previous command
		setB(3, { history: 'ignore' }) // squashes with the previous command

		expect(getState()).toMatchObject({ a: 1, b: 3 })

		manager.undo()

		expect(getState()).toMatchObject({ a: 1, b: 0 })

		manager.redo()

		expect(getState()).toMatchObject({ a: 1, b: 2 }) // B2->3 was ignore
	})

	it('nested ignore', () => {
		manager._mark('')
		manager.batch(
			() => {
				setA(1)
				// even though we set this to record, it will still be ignored
				manager.batch(() => setB(1), { history: 'record' })
				setA(2)
			},
			{ history: 'ignore' }
		)
		expect(getState()).toMatchObject({ a: 2, b: 1 })

		// changes were ignored:
		manager.undo()
		expect(getState()).toMatchObject({ a: 2, b: 1 })

		manager._mark('')
		manager.batch(
			() => {
				setA(3)
				manager.batch(() => setB(2), { history: 'ignore' })
			},
			{ history: 'record-preserveRedoStack' }
		)
		expect(getState()).toMatchObject({ a: 3, b: 2 })

		// changes to A were recorded, but changes to B were ignore:
		manager.undo()
		expect(getState()).toMatchObject({ a: 2, b: 2 })

		// We can still redo because we preserved the redo stack:
		manager.redo()
		expect(getState()).toMatchObject({ a: 3, b: 2 })
	})

	it('squashes changes across marks into one reversible step', () => {
		manager._mark('a')
		setA(1)
		manager._mark('b')
		setB(1)
		setB(2)
		setB(3)
		manager._mark('')
		setA(2)
		setB(4)
		manager._mark('')
		setB(5)
		setB(6)

		expect(getState()).toMatchObject({ a: 2, b: 6 })

		manager.squashToMark('b')

		// does not affect state
		expect(getState()).toMatchObject({ a: 2, b: 6 })

		// but now undoing should take us back to a
		manager.undo()
		expect(getState()).toMatchObject({ a: 1, b: 0 })

		// and redoing should take us back to the end
		manager.redo()
		expect(getState()).toMatchObject({ a: 2, b: 6 })

		// and we can get back to the start with two undos
		manager.undo().undo()
		expect(getState()).toMatchObject({ a: 0, b: 0 })

		manager.redo().redo()
		manager.squashToMark('a')

		expect(getState()).toMatchObject({ a: 2, b: 6 })
		manager.undo()
		expect(getState()).toMatchObject({ a: 0, b: 0 })
	})
})

describe('HistoryManager constructor and lifecycle', () => {
	let store: Store<TestRecord>

	beforeEach(() => {
		store = new Store({ schema: testSchema, props: null })
		store.put([testSchema.types.test.create({ id: ids.a, value: 0 })])
	})

	it('stops recording store changes after disposal', () => {
		const manager = new HistoryManager({ store })
		manager.dispose()
		store.update(ids.a, (s) => ({ ...s, value: 1 }))
		expect(store.get(ids.a)?.value).toBe(1)
		expect(manager.getNumUndos()).toBe(0)
	})

	it('should handle errors in batch operations with annotateError', () => {
		const mockAnnotateError = vi.fn()
		const manager = new HistoryManager({ store, annotateError: mockAnnotateError })

		const errorFn = () => {
			throw new Error('Test error')
		}

		expect(() => manager.batch(errorFn)).toThrow('Test error')
		expect(mockAnnotateError).toHaveBeenCalledWith(expect.any(Error))
	})

	it('should handle nested batch error scenarios', () => {
		const mockAnnotateError = vi.fn()
		const manager = new HistoryManager({ store, annotateError: mockAnnotateError })

		const nestedErrorFn = () => {
			manager.batch(() => {
				throw new Error('Nested error')
			})
		}

		expect(() => manager.batch(nestedErrorFn)).toThrow('Nested error')
		expect(mockAnnotateError).toHaveBeenCalledWith(expect.any(Error))
	})
})

describe('HistoryManager getters and utilities', () => {
	let manager: HistoryManager<TestRecord>
	let store: Store<TestRecord>

	beforeEach(() => {
		store = new Store({ schema: testSchema, props: null })
		store.put([testSchema.types.test.create({ id: ids.a, value: 0 })])
		manager = new HistoryManager({ store })
	})

	describe('getNumUndos and getNumRedos', () => {
		it('should return 0 for empty history', () => {
			expect(manager.getNumUndos()).toBe(0)
			expect(manager.getNumRedos()).toBe(0)
		})

		it('should count undos correctly with pending changes', () => {
			store.update(ids.a, (s) => ({ ...s, value: 1 }))
			expect(manager.getNumUndos()).toBe(1)
			expect(manager.getNumRedos()).toBe(0)
		})

		it('should count undos and redos after operations', () => {
			expect(manager.getNumUndos()).toBe(0)
			expect(manager.getNumRedos()).toBe(0)

			store.update(ids.a, (s) => ({ ...s, value: 1 }))
			expect(manager.getNumUndos()).toBe(1)
			expect(manager.getNumRedos()).toBe(0)

			manager._mark('mark1')

			expect(manager.getNumUndos()).toBe(2)
			expect(manager.getNumRedos()).toBe(0)

			store.update(ids.a, (s) => ({ ...s, value: 2 }))

			// Based on actual behavior: 1 pending + 1 mark + 1 flushed = 3
			expect(manager.getNumUndos()).toBe(3)
			expect(manager.getNumRedos()).toBe(0)

			manager.undo()
			expect(manager.getNumUndos()).toBe(1) // After undo, we're back to just the first operation
			expect(manager.getNumRedos()).toBe(2) // Undo moved 2 items to redo stack (pending + mark)
		})

		it('should count correctly after clearing redo stack', () => {
			store.update(ids.a, (s) => ({ ...s, value: 1 }))
			manager.undo()
			expect(manager.getNumRedos()).toBe(1)

			store.update(ids.a, (s) => ({ ...s, value: 2 }))
			expect(manager.getNumRedos()).toBe(0)
		})

		it('should only report replaying while undoing or redoing', () => {
			const replayStates: boolean[] = []
			const dispose = store.addHistoryInterceptor(() => {
				replayStates.push(manager.isReplaying())
			})

			store.update(ids.a, (s) => ({ ...s, value: 1 }))
			expect(replayStates).toEqual([false])

			replayStates.length = 0
			manager.undo()
			expect(replayStates).toEqual([true])
			expect(manager.isReplaying()).toBe(false)

			replayStates.length = 0
			manager.redo()
			expect(replayStates).toEqual([true])
			expect(manager.isReplaying()).toBe(false)

			replayStates.length = 0
			manager.batch(
				() => {
					store.update(ids.a, (s) => ({ ...s, value: 2 }))
				},
				{ history: 'ignore' }
			)
			expect(replayStates).toEqual([false])
			expect(manager.isReplaying()).toBe(false)

			dispose()
		})
	})

	describe('getMarkIdMatching', () => {
		it('should return null when no marks exist', () => {
			expect(manager.getMarkIdMatching('test')).toBeNull()
		})

		it('should find marks by substring', () => {
			manager._mark('test-mark-1')
			store.update(ids.a, (s) => ({ ...s, value: 1 }))
			manager._mark('other-mark-2')

			expect(manager.getMarkIdMatching('test')).toBe('test-mark-1')
			expect(manager.getMarkIdMatching('other')).toBe('other-mark-2')
			expect(manager.getMarkIdMatching('mark')).toBe('other-mark-2') // returns most recent
		})

		it('should return null for non-existent substrings', () => {
			manager._mark('test-mark')
			expect(manager.getMarkIdMatching('nonexistent')).toBeNull()
		})

		it('should find marks after undo operations', () => {
			manager._mark('initial-mark')
			store.update(ids.a, (s) => ({ ...s, value: 1 }))
			manager._mark('second-mark')
			store.update(ids.a, (s) => ({ ...s, value: 2 }))

			manager.undo()
			expect(store.get(ids.a)?.value).toBe(1)
			expect(manager.getMarkIdMatching('initial')).toBe('initial-mark')
			expect(manager.getMarkIdMatching('second')).toBeNull()
		})
	})

	describe('clear method', () => {
		it('should clear all history', () => {
			store.update(ids.a, (s) => ({ ...s, value: 1 }))
			manager._mark('test-mark')
			store.update(ids.a, (s) => ({ ...s, value: 2 }))

			manager.undo()
			expect(manager.getNumRedos()).toBeGreaterThan(0)
			expect(manager.getNumUndos()).toBeGreaterThan(0)

			manager.clear()

			expect(manager.getNumUndos()).toBe(0)
			expect(manager.getNumRedos()).toBe(0)
		})

		it('should clear pending diffs', () => {
			store.update(ids.a, (s) => ({ ...s, value: 1 }))
			expect(manager.getNumUndos()).toBe(1)

			manager.clear()
			expect(manager.getNumUndos()).toBe(0)
		})

		it('should allow new operations after clearing', () => {
			store.update(ids.a, (s) => ({ ...s, value: 1 }))
			manager.clear()

			store.update(ids.a, (s) => ({ ...s, value: 2 }))
			expect(manager.getNumUndos()).toBe(1)

			manager.undo()
			expect(store.get(ids.a)!.value).toBe(1) // Should undo to value before the new operation
		})
	})

	describe('debug method', () => {
		it('should return debug information', () => {
			store.update(ids.a, (s) => ({ ...s, value: 1 }))
			manager._mark('test-mark')
			store.update(ids.a, (s) => ({ ...s, value: 2 }))

			expect(manager.debug()).toMatchObject({
				undos: [
					{ type: 'stop', id: 'test-mark' },
					{ type: 'diff', diff: { updated: { [ids.a]: [{ value: 0 }, { value: 1 }] } } },
				],
				redos: [],
				pendingDiff: {
					isEmpty: false,
					diff: { updated: { [ids.a]: [{ value: 1 }, { value: 2 }] } },
				},
			})
		})

		it('should show correct state information', () => {
			const debug = manager.debug()
			expect(debug.state).toBe('recording')
		})

		it('should reflect changes after undo/redo', () => {
			store.update(ids.a, (s) => ({ ...s, value: 1 }))
			manager.undo()

			const { redos } = manager.debug()
			expect(redos).toMatchObject([
				{ type: 'diff', diff: { updated: { [ids.a]: [{ value: 0 }, { value: 1 }] } } },
			])
			expect(store.get(ids.a)?.value).toBe(0)
			manager.redo()
			expect(manager.debug()).toMatchObject({ undos: redos, redos: [] })
			expect(store.get(ids.a)?.value).toBe(1)
		})
	})
})

describe('HistoryManager error scenarios and edge cases', () => {
	let manager: HistoryManager<TestRecord>
	let store: Store<TestRecord>

	beforeEach(() => {
		store = new Store({ schema: testSchema, props: null })
		store.put([testSchema.types.test.create({ id: ids.a, value: 0 })])
		manager = new HistoryManager({ store })
	})

	describe('squashToMark error handling', () => {
		it('should handle non-existent mark gracefully', () => {
			store.update(ids.a, (s) => ({ ...s, value: 1 }))
			const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

			manager.squashToMark('non-existent-mark')

			expect(consoleSpy).toHaveBeenCalledWith(
				'Could not find mark to squash to: ',
				'non-existent-mark'
			)
			consoleSpy.mockRestore()
		})

		it('should handle empty stack when squashing', () => {
			const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

			try {
				manager.squashToMark('non-existent')
				expect(consoleSpy).toHaveBeenCalledWith(
					'Could not find mark to squash to: ',
					'non-existent'
				)
				expect(manager.debug()).toMatchObject({
					undos: [],
					redos: [],
					pendingDiff: { isEmpty: true },
				})
			} finally {
				consoleSpy.mockRestore()
			}
		})

		it('should return early when no changes to squash', () => {
			manager._mark('test-mark')

			const before = structuredClone(manager.debug())
			expect(manager.squashToMark('test-mark')).toBe(manager)
			expect(manager.debug()).toEqual(before)
		})
	})

	describe('bailToMark with non-existent marks', () => {
		it('should handle non-existent mark in bailToMark', () => {
			store.update(ids.a, (s) => ({ ...s, value: 1 }))
			const originalValue = store.get(ids.a)!.value

			manager.bailToMark('non-existent-mark')

			// Should not change anything when mark doesn't exist
			expect(store.get(ids.a)!.value).toBe(originalValue)
		})

		it('should preserve pending diff when mark is not found', () => {
			manager._mark('real-mark')
			store.update(ids.a, (s) => ({ ...s, value: 1 }))

			// bail to a mark that doesn't exist
			manager.bailToMark('non-existent-mark')

			// the pending diff should still be intact
			expect(store.get(ids.a)!.value).toBe(1)
			expect(manager.getNumUndos()).toBeGreaterThan(0)

			// a subsequent bail to the real mark should still work
			manager.bailToMark('real-mark')
			expect(store.get(ids.a)!.value).toBe(0)
		})

		it('should find mark correctly when it exists', () => {
			manager._mark('existing-mark')
			store.update(ids.a, (s) => ({ ...s, value: 1 }))
			store.update(ids.a, (s) => ({ ...s, value: 2 }))

			manager.bailToMark('existing-mark')
			expect(store.get(ids.a)!.value).toBe(0)
		})
	})

	describe('empty stack operations', () => {
		it('should handle undo on empty stack', () => {
			expect(() => manager.undo()).not.toThrow()
			expect(manager.getNumUndos()).toBe(0)
		})

		it('should handle redo on empty stack', () => {
			expect(() => manager.redo()).not.toThrow()
			expect(manager.getNumRedos()).toBe(0)
		})

		it('should handle bail on empty stack', () => {
			expect(() => manager.bail()).not.toThrow()
			expect(manager.getNumUndos()).toBe(0)
		})
	})

	describe('batch operation edge cases', () => {
		it('should handle nested batches correctly', () => {
			let callCount = 0

			manager.batch(() => {
				callCount++
				manager.batch(() => {
					callCount++
					store.update(ids.a, (s) => ({ ...s, value: 1 }))
				})
				store.update(ids.a, (s) => ({ ...s, value: 2 }))
			})

			expect(callCount).toBe(2)
			expect(store.get(ids.a)!.value).toBe(2)
			manager.undo()
			expect(store.get(ids.a)?.value).toBe(0)
			expect(manager.getNumUndos()).toBe(0)
		})

		it('records an undoable batch after another batch throws', () => {
			expect(() =>
				manager.batch(() => {
					store.update(ids.a, (s) => ({ ...s, value: 1 }))
					throw new Error('Test error')
				})
			).toThrow('Test error')
			const before = store.get(ids.a)?.value
			manager._mark('after-error')
			manager.batch(() => {
				store.update(ids.a, (s) => ({ ...s, value: 2 }))
			})
			expect(store.get(ids.a)?.value).toBe(2)
			manager.undo()
			expect(store.get(ids.a)?.value).toBe(before)
		})

		it('records an undoable write with undefined batch options', () => {
			manager.batch(() => {
				store.update(ids.a, (s) => ({ ...s, value: 1 }))
			}, undefined)
			expect(store.get(ids.a)?.value).toBe(1)
			manager.undo()
			expect(store.get(ids.a)?.value).toBe(0)
		})
	})

	describe('large history operations', () => {
		it('should handle many undo operations', () => {
			// Create operations with marks - based on existing test pattern
			for (let i = 1; i <= 10; i++) {
				store.update(ids.a, (s) => ({ ...s, value: i }))
				if (i % 3 === 0) manager._mark(`mark-${i}`)
			}

			for (const expected of [9, 6, 3]) {
				manager.undo()
				expect(store.get(ids.a)?.value).toBe(expected)
			}
		})

		it('should handle alternating undo/redo operations', () => {
			for (let i = 1; i <= 10; i++) {
				store.update(ids.a, (s) => ({ ...s, value: i }))
			}

			for (let i = 0; i < 5; i++) {
				manager.undo()
				expect(store.get(ids.a)?.value).toBe(0)
				manager.redo()
				expect(store.get(ids.a)?.value).toBe(10)
			}
		})
	})

	describe('concurrent-like operations', () => {
		it('should handle rapid sequential operations', () => {
			const initialValue = store.get(ids.a)!.value

			// Rapid fire updates
			for (let i = 1; i <= 20; i++) {
				store.update(ids.a, (s) => ({ ...s, value: i }))
			}

			manager.undo()
			expect(store.get(ids.a)!.value).toBe(initialValue)
		})
	})
})

describe('HistoryManager and rolled-back transactions', () => {
	let store: Store<TestRecord>
	let manager: HistoryManager<TestRecord>
	const set = (id: TestRecordId, value: number) => store.update(id, (r) => ({ ...r, value }))
	const boom = () => {
		throw new Error('boom')
	}

	beforeEach(() => {
		store = new Store({ schema: testSchema, props: null })
		store.put([
			testSchema.types.test.create({ id: ids.a, value: 0 }),
			testSchema.types.test.create({ id: ids.b, value: 0 }),
		])
		manager = new HistoryManager({ store })
	})

	const rollbacks: [string, (change: () => void) => void][] = [
		['a batch that throws', (change) => manager.batch(() => (change(), boom()))],
		[
			'a transaction around a change that went through',
			(change) => transact(() => (change(), boom())),
		],
		[
			'a transaction around one that committed',
			(change) => transaction(() => (transaction(change), boom())),
		],
	]

	it.each(rollbacks)('keeps changes out of undo and redo after %s', (_name, rollBack) => {
		manager._mark('start')
		expect(() => rollBack(() => set(ids.a, 1))).toThrow('boom')
		expect(store.get(ids.a)!.value).toBe(0)

		manager._mark('next')
		set(ids.b, 1)
		manager.undo().undo().redo().redo()

		expect(store.get(ids.a)!.value).toBe(0)
		expect(store.get(ids.b)!.value).toBe(1)
	})

	const create = (id: TestRecordId) => store.put([testSchema.types.test.create({ id, value: 5 })])
	it.each<[string, () => void, () => void]>([
		['an update of an updated record', () => set(ids.a, 1), () => set(ids.a, 2)],
		['a delete of an updated record', () => set(ids.a, 1), () => store.remove([ids.a])],
		['an update of a created record', () => create(ids.count), () => set(ids.count, 6)],
		['a delete of a created record', () => create(ids.count), () => store.remove([ids.count])],
		['a create of a deleted record', () => store.remove([ids.a]), () => create(ids.a)],
		[
			// the unrecorded delete leaves the record in both `updated` and `added`
			'an update of a record re-created after an unrecorded delete',
			() => {
				set(ids.a, 1)
				manager.batch(() => store.remove([ids.a]), { history: 'ignore' })
				create(ids.a)
			},
			() => set(ids.a, 9),
		],
	])('puts the pending diff back after rolling back %s', (_name, pending, rolledBack) => {
		pending()
		const before = structuredClone(manager.debug().pendingDiff)

		expect(() => transact(() => (rolledBack(), boom()))).toThrow('boom')

		expect(manager.debug().pendingDiff).toEqual(before)
	})

	it('keeps earlier changes undoable when a mark is rolled back', () => {
		set(ids.a, 1)
		expect(() =>
			transact(() => {
				manager._mark('mark')
				boom()
			})
		).toThrow('boom')

		manager.undo()

		expect(store.get(ids.a)!.value).toBe(0)
	})
})
