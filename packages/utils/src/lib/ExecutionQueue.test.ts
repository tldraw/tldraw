import { vi } from 'vitest'
import { promiseWithResolve, sleep } from './control'
import { ExecutionQueue } from './ExecutionQueue'

const tick = () => Promise.resolve()

describe('ExecutionQueue', () => {
	it('executes tasks sequentially', async () => {
		const queue = new ExecutionQueue()
		let numExecutions = 0

		await queue.push(async () => {
			await sleep(1)
			numExecutions++
		})

		//number of exeutions is 1 because we await the first task
		expect(numExecutions).toBe(1)

		// push without awaiting
		queue.push(async () => {
			await sleep(1)
			numExecutions++
		})

		// number of exeutions is still 1 because we didn't await the second task
		expect(numExecutions).toBe(1)

		await sleep(5) // wait for the second task to finish

		// number of exeutions is 2 because we waited for the second task to finish
		expect(numExecutions).toBe(2)
	})

	it('queues tasks when one is already executing', async () => {
		const completions: string[] = []
		const promise = promiseWithResolve()
		const queue = new ExecutionQueue()

		const persistPromiseA = queue.push(async () => {
			await promise
			completions.push('A')
		})

		const persistPromiseB = queue.push(async () => {
			completions.push('B')
		})

		await tick()
		expect(completions).toEqual([])

		promise.resolve(undefined)
		await persistPromiseA
		expect(completions).toEqual(['A'])
		await persistPromiseB
		expect(completions).toEqual(['A', 'B'])
	})

	it('propagates errors from tasks', async () => {
		const queue = new ExecutionQueue()
		const promise = promiseWithResolve()

		const result = queue.push(async () => {
			await promise
		})

		promise.reject(new Error('oh no'))

		await expect(result).rejects.toThrow('oh no')
	})

	it('waits the configured interval between tasks', async () => {
		vi.useFakeTimers()
		try {
			const queue = new ExecutionQueue(10)
			const order: string[] = []
			const first = queue.push(async () => {
				order.push('A')
			})
			const second = queue.push(async () => {
				order.push('B')
			})

			await vi.advanceTimersByTimeAsync(9)
			expect(order).toEqual(['A'])
			await vi.advanceTimersByTimeAsync(1)
			expect(order).toEqual(['A', 'B'])
			await vi.runAllTimersAsync()
			await Promise.all([first, second])
		} finally {
			vi.useRealTimers()
		}
	})

	it('isEmpty returns correct state', async () => {
		const queue = new ExecutionQueue()

		// Initially empty
		expect(queue.isEmpty()).toBe(true)

		// After adding a task, should not be empty
		const taskPromise = queue.push(async () => {
			await sleep(1)
		})

		expect(queue.isEmpty()).toBe(false)

		// Resolve the task and wait a tick for it to finish
		await taskPromise
		await tick()

		// Should be empty again
		expect(queue.isEmpty()).toBe(true)
	})

	it('close lets the running task finish, discards pending tasks and accepts new work', async () => {
		const queue = new ExecutionQueue()
		const gate = promiseWithResolve()
		const order: string[] = []
		const running = queue.push(async () => {
			await gate
			order.push('running')
		})
		queue.push(() => order.push('pending 1'))
		queue.push(() => order.push('pending 2'))
		queue.close()
		const next = queue.push(() => order.push('new'))
		gate.resolve(undefined)
		await Promise.all([running, next])
		expect(order).toEqual(['running', 'new'])
	})

	it('handles multiple rapid push calls', async () => {
		const queue = new ExecutionQueue()
		const executionOrder: number[] = []

		// Add multiple tasks rapidly without awaiting
		const promises = []
		for (let i = 0; i < 5; i++) {
			promises.push(
				queue.push(async () => {
					executionOrder.push(i)
				})
			)
		}

		// Wait for all tasks to complete
		await Promise.all(promises)

		// Should execute in order
		expect(executionOrder).toEqual([0, 1, 2, 3, 4])
	})
})
