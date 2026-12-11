import { describe, expect, it } from 'vitest'
import { McpCallBudget, McpCallCounter } from './mcpCallCounter'

const BUDGET: McpCallBudget = { name: 'comments', limit: 3, windowMs: 60_000 }

function countCalls(counter: McpCallCounter, userId: string, calls: number, now: number) {
	return Array.from({ length: calls }, () => counter.countAndCheck(userId, BUDGET, now))
}

describe('McpCallCounter', () => {
	it('lets an account through up to the limit, then refuses it', () => {
		const counter = new McpCallCounter()

		expect(countCalls(counter, 'user_1', 5, 0)).toEqual([false, false, false, true, true])
	})

	it('counts each account on its own', () => {
		const counter = new McpCallCounter()
		countCalls(counter, 'user_noisy', 4, 0)

		expect(counter.countAndCheck('user_quiet', BUDGET, 0)).toBe(false)
	})

	it('starts a new window once the old one lapses, timed from its first call', () => {
		const counter = new McpCallCounter()
		countCalls(counter, 'user_1', 4, 0)

		expect(counter.countAndCheck('user_1', BUDGET, 59_999)).toBe(true)
		expect(countCalls(counter, 'user_1', 4, 60_000)).toEqual([false, false, false, true])
	})
})
