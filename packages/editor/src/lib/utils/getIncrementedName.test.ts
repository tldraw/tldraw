import { describe, expect, it } from 'vitest'
import { getIncrementedName } from './getIncrementedName'

describe('getIncrementedName', () => {
	it.each([
		['Page', [], 'Page'],
		['Page', ['Page'], 'Page 1'],
		['Page 1', ['Page 1', 'Page 2'], 'Page 3'],
		['Page 9', ['Page 9'], 'Page 10'],
		['Page 999999999999999', ['Page 999999999999999'], 'Page 1000000000000000'],
		['Card 9534123456789012', ['Card 9534123456789012'], 'Card 9534123456789012 1'],
		[
			'Card 9534123456789012',
			['Card 9534123456789012', 'Card 9534123456789012 1'],
			'Card 9534123456789012 2',
		],
	])('%s with %j -> %s', (name, others, expected) => {
		expect(getIncrementedName(name, others)).toBe(expected)
	})
})
