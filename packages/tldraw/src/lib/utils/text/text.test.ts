import { cleanupText } from '../text/text'

describe(cleanupText, () => {
	it.each(['', ' ', '   '])('cleans whitespace-only input %j to empty text', (text) => {
		expect(cleanupText(text)).toBe('')
	})
})
