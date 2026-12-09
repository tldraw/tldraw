import { describe, expect, it } from 'vitest'
import { isAvifAnimated } from './avif'

describe('isAvifAnimated', () => {
	// Complete file-type boxes from FFmpeg AVIFs encoded from one and two
	// frames of testsrc2 at 64x64. The sequence uses the avis major brand.
	it.each([
		['still', '\x00\x00\x00\x20ftypavif\x00\x00\x00\x00avifmif1miafMA1B', false],
		['sequence', '\x00\x00\x00\x2cftypavis\x00\x00\x00\x00avisavifmsf1iso8mif1miafMA1B', true],
	] as const)('recognizes the %s AVIF header', (_, header, animated) => {
		expect(isAvifAnimated(new TextEncoder().encode(header).buffer)).toBe(animated)
	})

	it('returns false for buffer smaller than 4 bytes', () => {
		const buffer = new ArrayBuffer(3)
		// Accessing index 3 should return undefined, which !== 44
		expect(isAvifAnimated(buffer)).toBe(false)
	})
})
