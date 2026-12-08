import { wrapAnsi } from './wrap-ansi'

describe('wrapAnsi', () => {
	it('fits as many complete words as possible on each line', () => {
		expect(wrapAnsi('This is a long string that should be wrapped at 20 characters', 20, {})).toBe(
			'This is a long\nstring that should\nbe wrapped at 20\ncharacters'
		)
	})
	it.each(['', '   '])('trims blank input %j', (input) => {
		expect(wrapAnsi(input, 10, {})).toBe('')
	})
	it('keeps an overlong word intact on its own line by default', () => {
		expect(wrapAnsi('one abcdefghijk two three', 7, {})).toBe('one\nabcdefghijk\ntwo\nthree')
	})
	it('fills the remaining columns mid-word when word wrapping is off', () => {
		expect(wrapAnsi('ab cdefghijkl', 5, { wordWrap: false })).toBe('ab cd\nefghi\njkl')
	})
	it('splits an overlong word in hard mode without dropping characters', () => {
		expect(wrapAnsi('abcdefghijk', 5, { hard: true })).toBe('abcde\nfghij\nk')
	})
	it('wraps accented text without losing characters', () => {
		expect(wrapAnsi('café résumé naïve', 10, {})).toBe('café\nrésumé\nnaïve')
	})
	it('preserves explicit breaks and blank lines while wrapping each paragraph', () => {
		expect(wrapAnsi('one two three\n\nfour five six', 8, {})).toBe(
			'one two\nthree\n\nfour\nfive six'
		)
	})
	it('normalizes CRLF to LF', () => {
		expect(wrapAnsi('a\r\nb\r\nc', 10, {})).toBe('a\nb\nc')
	})
	it.each([0, -5])('keeps each word intact at width %i in soft mode', (width) => {
		expect(wrapAnsi('one two three', width, {})).toBe('one\ntwo\nthree')
	})
	describe('whitespace and indentation', () => {
		it('trims the ends of each line by default, including spaces at a wrap', () => {
			expect(wrapAnsi('   one    two    three   ', 6, {})).toBe('one\ntwo\nthree')
		})
		it('preserves padding on both sides when trimming is disabled', () => {
			expect(wrapAnsi('  padded  ', 20, { trim: false })).toBe('  padded  ')
		})
		it('uses the full width on every line with an empty indent', () => {
			expect(wrapAnsi('one two six ten', 7, { indent: '' })).toBe('one two\nsix ten')
		})
		it('reserves space for the indent on each continuation line', () => {
			expect(wrapAnsi('one two six ten', 7, { indent: '  ' })).toBe('one two\n  six\n  ten')
		})
		it('counts the original first-line padding separately from the continuation indent', () => {
			expect(wrapAnsi('   one two four five', 9, { indent: ' ' })).toBe('   one\n two four\n five')
		})
	})
	describe('terminal formatting', () => {
		const red = '\u001b[31m'
		const resetColor = '\u001b[39m'
		const bold = '\u001b[1m'
		const resetBold = '\u001b[22m'
		it('preserves escape codes even without visible text', () => {
			expect(wrapAnsi(red + resetColor, 10, {})).toBe(red + resetColor)
		})
		it('counts only visible columns and closes and reopens color across the break', () => {
			expect(wrapAnsi(`${red}one two three${resetColor}`, 7, {})).toBe(
				`${red}one two${resetColor}\n${red}three${resetColor}`
			)
		})
		it('closes and reopens the same hyperlink across a break', () => {
			const open = '\u001b]8;;https://example.com\u0007'
			const close = '\u001b]8;;\u0007'
			expect(wrapAnsi(`${open}link text${close}`, 4, {})).toBe(
				`${open}link${close}\n${open}text${close}`
			)
		})
		it('preserves color and bold text across lines', () => {
			const input = `${red}${bold}one two${resetBold}${resetColor}`
			// The outer color stays active while the inner bold style is reset and reopened.
			expect(wrapAnsi(input, 3, {})).toBe(
				`${red}${bold}one${resetBold}\n${bold}two${resetBold}${resetColor}`
			)
		})
		it('indents every continuation inside the reopened color', () => {
			expect(wrapAnsi(`${red}one two six${resetColor}`, 5, { indent: '  ' })).toBe(
				`${red}one${resetColor}\n${red}  two${resetColor}\n${red}  six${resetColor}`
			)
		})
		it('hard-wraps a styled word by visible width and restores the style', () => {
			expect(wrapAnsi(`${bold}abcdefgh${resetBold}`, 3, { hard: true })).toBe(
				`${bold}abc${resetBold}\n${bold}def${resetBold}\n${bold}gh${resetBold}`
			)
		})
	})
})
