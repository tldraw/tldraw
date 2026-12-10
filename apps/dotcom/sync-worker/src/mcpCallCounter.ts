export interface McpCallBudget {
	name: 'comments'
	limit: number
	windowMs: number
}

/**
 * Per-account call counts kept in a board's durable object, for the MCP rate limits that have to
 * hold across Cloudflare locations. A rate limit binding counts each location separately and only
 * approximately; a board has one durable object worldwide, so a count here is the same wherever the
 * call landed.
 *
 * In memory only: a count is worth nothing once its window lapses, and a caller polling fast enough
 * to matter keeps the object awake.
 */
export class McpCallCounter {
	private readonly windows = new Map<string, { endsAt: number; count: number }>()

	/** Counts one call against the account's budget and says whether that put it over. */
	countAndCheck(userId: string, budget: McpCallBudget, now = Date.now()): boolean {
		// Without this an account that called once would hold its entry for as long as the object lives.
		for (const [key, window] of this.windows) {
			if (window.endsAt <= now) this.windows.delete(key)
		}
		const key = `${budget.name}:${userId}`
		const window = this.windows.get(key) ?? { endsAt: now + budget.windowMs, count: 0 }
		window.count++
		this.windows.set(key, window)
		return window.count > budget.limit
	}
}
