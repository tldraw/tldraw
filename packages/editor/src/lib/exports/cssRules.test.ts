import { isDefaultStyle } from './cssRules'

const defaultStyles = {
	color: 'rgb(0, 0, 0)',
	'font-weight': '400',
	'text-wrap-mode': 'wrap',
	'background-color': 'rgba(0, 0, 0, 0)',
}

describe('isDefaultStyle', () => {
	it('leaves out a default value no ancestor sets', () => {
		expect(isDefaultStyle('color', 'rgb(0, 0, 0)', { defaultStyles, parentStyles: {} })).toBe(true)
	})

	it('keeps a value that is not the default', () => {
		expect(isDefaultStyle('font-weight', '700', { defaultStyles, parentStyles: {} })).toBe(false)
	})

	it.each([
		['color', 'rgb(0, 0, 0)', 'rgb(255, 0, 0)'],
		['font-weight', '400', '700'],
		['text-wrap-mode', 'wrap', 'nowrap'],
	])('keeps a default %s under an ancestor that sets another', (property, value, parentValue) => {
		const parentStyles = { [property]: parentValue }
		expect(isDefaultStyle(property, value, { defaultStyles, parentStyles })).toBe(false)
	})

	it('leaves out an inherited default its ancestor shares', () => {
		const parentStyles = { 'font-weight': '400' }
		expect(isDefaultStyle('font-weight', '400', { defaultStyles, parentStyles })).toBe(true)
	})

	it('leaves out a default that is not inherited, whatever an ancestor sets', () => {
		const parentStyles = { 'background-color': 'rgb(255, 0, 0)' }
		const value = 'rgba(0, 0, 0, 0)'
		expect(isDefaultStyle('background-color', value, { defaultStyles, parentStyles })).toBe(true)
	})
})
