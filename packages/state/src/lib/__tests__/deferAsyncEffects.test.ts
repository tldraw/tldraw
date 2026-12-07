import { promiseWithResolve, sleep } from '@tldraw/utils'
import { vi } from 'vitest'
import { atom } from '../Atom'
import { computed } from '../Computed'
import { react } from '../EffectScheduler'
import { beforeTransactionCommit, deferAsyncEffects, transact, transaction } from '../transactions'

// Tests for SPEC.md §12 (async transactions: deferAsyncEffects).
// Rule IDs like [AT3] in test names refer to that document.

describe('deferAsyncEffects (AT)', () => {
	it('[AT1] defers effects until the async transaction commits', async () => {
		const a = atom('', 0)
		const b = atom('', 0)
		const effectCalls = vi.fn()

		react('', () => {
			a.get()
			b.get()
			effectCalls()
		})

		expect(effectCalls).toHaveBeenCalledTimes(1)

		const txPromise = deferAsyncEffects(async () => {
			a.set(1)
			expect(effectCalls).toHaveBeenCalledTimes(1) // no effect yet
			await sleep(1)
			b.set(2)
			expect(effectCalls).toHaveBeenCalledTimes(1) // still no effect
		})

		await txPromise
		expect(effectCalls).toHaveBeenCalledTimes(2) // effect runs after commit
	})

	it('[AT1] keeps computed signals up to date during the async transaction', async () => {
		const a = atom('', 1)
		const doubled = computed('', () => a.get() * 2)

		expect(doubled.get()).toBe(2)

		await deferAsyncEffects(async () => {
			a.set(5)
			// computed should update during transaction
			expect(doubled.get()).toBe(10)
			await sleep(1)
			a.set(10)
			expect(doubled.get()).toBe(20)
		})

		// computed should update after commit
		expect(doubled.get()).toBe(20)
		expect(a.get()).toBe(10)
	})

	it('[AT2] throws if kicked off during a sync transaction', async () => {
		const a = atom('', 0)
		let txp: any = null
		transact(() => {
			txp = deferAsyncEffects(async () => {
				expect(a.get()).toBe(1)
				a.set(2)
			})
			a.set(1)
		})

		await expect(txp).rejects.toMatchInlineSnapshot(
			`[Error: deferAsyncEffects cannot be called during a sync transaction]`
		)
	})

	it('[AT2] allows sync transactions inside the async body', async () => {
		const a = atom('', 0)

		await deferAsyncEffects(async () => {
			a.set(1)
			transaction(() => {
				a.set(2)
			})
			expect(a.get()).toBe(2)
		})
		expect(a.get()).toBe(2)
	})

	it('[AT2] allows transact inside the async body', async () => {
		const a = atom('', 0)

		await deferAsyncEffects(async () => {
			a.set(1)
			transact(() => {
				a.set(2)
			})
			expect(a.get()).toBe(2)
		})
		expect(a.get()).toBe(2)
	})

	it('[AT3] rolls back all changes on exception', async () => {
		const a = atom('', 0)
		const b = atom('', 0)

		await expect(
			deferAsyncEffects(async () => {
				a.set(1)
				b.set(2)
				throw new Error('test error')
			})
		).rejects.toThrow('test error')

		expect(a.get()).toBe(0)
		expect(b.get()).toBe(0)
	})

	it('[AT3][T6] effects never observe partially restored values when an async transaction aborts', async () => {
		// Regression: the rollback used to run after the async transaction had been cleared, so each
		// restoring set flushed effects on its own and they saw one atom restored but not the other.
		const a = atom('', 1)
		const b = atom('', 1)
		const seen: string[] = []
		react('', () => {
			seen.push(`${a.get()},${b.get()}`)
		})
		seen.length = 0

		await expect(
			deferAsyncEffects(async () => {
				a.set(2)
				b.set(2)
				await sleep(1)
				throw new Error('boom')
			})
		).rejects.toThrow('boom')

		expect(seen).toEqual(['1,1'])
	})

	it('[AT3][AT4] rolls back everything when a nested async transaction throws', async () => {
		const a = atom('', 0)
		const b = atom('', 0)

		await expect(
			deferAsyncEffects(async () => {
				a.set(1)

				await deferAsyncEffects(async () => {
					b.set(2)
					throw new Error('inner error')
				})
			})
		).rejects.toThrow('inner error')

		expect(a.get()).toBe(0) // all changes should be rolled back
		expect(b.get()).toBe(0)
	})

	it('[AT4] nested writes notify observers only when the outer transaction commits', async () => {
		const a = atom('', 0)
		const seen: number[] = []
		const stop = react('', () => {
			seen.push(a.get())
		})
		await deferAsyncEffects(async () => {
			a.set(1)
			await deferAsyncEffects(async () => {
				a.set(2)
			})
			expect(a.get()).toBe(2)
			expect(seen).toEqual([0])
		})
		expect(seen).toEqual([0, 2])
		stop()
	})

	it('[AT4] overlapping transactions share writes and defer effects until both finish', async () => {
		const a = atom('', 0)
		const seen: number[] = []
		const stop = react('', () => {
			seen.push(a.get())
		})
		const release = promiseWithResolve()
		const first = deferAsyncEffects(async () => {
			a.set(1)
			await release
			return a.get()
		})
		const second = deferAsyncEffects(async () => {
			expect(a.get()).toBe(1)
			a.set(2)
			return 'second'
		})
		expect(await second).toBe('second')
		expect(seen).toEqual([0])
		release.resolve(undefined)
		expect(await first).toBe(2)
		expect(seen).toEqual([0, 2])
		stop()
	})

	it('[AT4] a nested transaction can outlive its caller without flushing effects early', async () => {
		const a = atom('', 0)
		const seen: number[] = []
		const stop = react('', () => {
			seen.push(a.get())
		})
		const release = promiseWithResolve()
		let inner!: Promise<void>
		await deferAsyncEffects(async () => {
			a.set(1)
			inner = deferAsyncEffects(async () => {
				a.set(2)
				await release
				a.set(3)
			})
			expect(a.get()).toBe(2)
		})
		expect(seen).toEqual([0])
		release.resolve(undefined)
		await inner
		expect(seen).toEqual([0, 3])
		stop()
	})

	it('[AT5] enters the async callback after the triggering reaction returns', async () => {
		const a = atom('', 0)
		const events: string[] = []
		let pending!: Promise<void>
		const stop = react('', () => {
			if (a.get() === 0) return
			pending = deferAsyncEffects(async () => {
				events.push('entered')
			})
			events.push('reaction finished')
		})
		a.set(1)
		await pending
		expect(events).toEqual(['reaction finished', 'entered'])
		stop()
	})

	it('[AT6] resolves to the return value of the function', async () => {
		await expect(deferAsyncEffects(async () => 'value')).resolves.toBe('value')
	})
})

describe('beforeTransactionCommit in an async transaction (T12)', () => {
	it('runs when the async transaction settles, and can roll it back', async () => {
		const a = atom('', 0)
		const seen: number[] = []

		await deferAsyncEffects(async () => {
			a.set(1)
			beforeTransactionCommit((rollback) => {
				seen.push(a.get())
				rollback()
			})
			await sleep(1)
			a.set(2)
		})

		expect(seen).toEqual([2])
		expect(a.get()).toBe(0)
	})
})
