import { afterEach, describe, expect, it, vi } from 'vitest'
import {
	LANGUAGES,
	TLLanguage,
	_getDefaultTranslationLocale,
	getDefaultTranslationLocale,
} from './translations'

interface DefaultLanguageTest {
	name: string
	input: string[]
	output: string
}

const originalWindow = global.window

describe('translations.ts', () => {
	describe('exports', () => {
		it('exposes a locale and label for a language entry', () => {
			// Test that TLLanguage type works correctly
			const testLanguage: TLLanguage = LANGUAGES[0]
			expect(testLanguage).toHaveProperty('locale')
			expect(testLanguage).toHaveProperty('label')
			expect(typeof testLanguage.locale).toBe('string')
			expect(typeof testLanguage.label).toBe('string')
		})
	})

	describe('getDefaultTranslationLocale', () => {
		afterEach(() => {
			// Restore original window
			global.window = originalWindow
			vi.clearAllMocks()
		})

		it.each([
			[['fr', 'en'], 'fr'],
			[['de', 'es', 'en'], 'de'],
		] as const)('uses the first supported browser preference in %j', (languages, expected) => {
			global.window = { navigator: { languages } } as any
			expect(getDefaultTranslationLocale()).toBe(expected)
		})

		it.each([null, undefined])(
			'falls back to English when navigator.languages is %s',
			(languages) => {
				global.window = { navigator: { languages } } as any
				expect(getDefaultTranslationLocale()).toBe('en')
			}
		)

		it('should return English in server environment (no window)', () => {
			// Mock server environment
			delete (global as any).window

			const locale = getDefaultTranslationLocale()
			expect(locale).toBe('en')
		})

		it('should handle undefined navigator gracefully', () => {
			// Mock browser environment without navigator
			global.window = {
				navigator: undefined,
			} as any

			const locale = getDefaultTranslationLocale()
			expect(locale).toBe('en')
		})

		it('should handle empty languages array', () => {
			// Mock browser environment with empty languages array
			global.window = {
				navigator: {
					languages: [],
				},
			} as any

			const locale = getDefaultTranslationLocale()
			expect(locale).toBe('en')
		})

		it('should work with complex browser language preferences', () => {
			// Test realistic browser scenario
			global.window = {
				navigator: {
					languages: ['zh-TW', 'zh', 'en-US', 'en'],
				},
			} as any

			const locale = getDefaultTranslationLocale()
			expect(locale).toBe('zh-tw') // Should match zh-TW exactly
		})
	})

	describe('_getDefaultTranslationLocale (internal logic)', () => {
		const tests: DefaultLanguageTest[] = [
			{ name: 'recognizes English directly', input: ['en'], output: 'en' },
			{ name: 'recognizes Brazilian Portuguese directly', input: ['pt-br'], output: 'pt-br' },
			{ name: 'normalizes a nondefault region', input: ['ZH-TW'], output: 'zh-tw' },
			{ name: 'falls back from Argentinian Spanish', input: ['es-AR'], output: 'es' },
			{ name: 'falls back from Japanese in Japan', input: ['ja-JP'], output: 'ja' },
			{ name: 'falls back from Arabic in Saudi Arabia', input: ['ar-SA'], output: 'ar' },

			{
				name: 'finds a matching language locale',
				input: ['fr'],
				output: 'fr',
			},
			{
				name: 'finds a matching region locale',
				input: ['pt-PT'],
				output: 'pt-pt',
			},
			{
				name: 'picks a region locale if no language locale available',
				input: ['pt'],
				output: 'pt-br',
			},
			{
				name: 'picks a language locale if no region locale available',
				input: ['fr-CA'],
				output: 'fr',
			},
			{
				name: 'picks the first language that loosely matches',
				input: ['fr-CA', 'pt-PT'],
				output: 'fr',
			},
		]

		for (const test of tests) {
			it(test.name, () => {
				expect(_getDefaultTranslationLocale(test.input)).toEqual(test.output)
			})
		}

		it('should return "en" when no locales provided', () => {
			expect(_getDefaultTranslationLocale([])).toBe('en')
		})

		it('should return "en" when no supported locales found', () => {
			expect(_getDefaultTranslationLocale(['xyz', 'abc', 'unknown'])).toBe('en')
		})

		it('should handle case insensitive matching', () => {
			expect(_getDefaultTranslationLocale(['FR'])).toBe('fr')
			expect(_getDefaultTranslationLocale(['PT-BR'])).toBe('pt-br')
			expect(_getDefaultTranslationLocale(['ZH-CN'])).toBe('zh-cn')
		})

		it('matches hyphenated regions regardless of case and falls back by language for underscores', () => {
			expect(_getDefaultTranslationLocale(['pT-pT'])).toBe('pt-pt')
			expect(_getDefaultTranslationLocale(['fr_CA'])).toBe('fr')
			expect(_getDefaultTranslationLocale(['pt_BR'])).toBe('pt-br')
			expect(_getDefaultTranslationLocale(['zh_CN'])).toBe('zh-cn')
			expect(_getDefaultTranslationLocale(['KO_KR'])).toBe('ko-kr')
		})

		it('should prioritize exact matches over fallbacks', () => {
			expect(_getDefaultTranslationLocale(['pt-pt', 'pt'])).toBe('pt-pt')
			expect(_getDefaultTranslationLocale(['zh-tw', 'zh'])).toBe('zh-tw')
		})

		it('should handle default region assignments correctly', () => {
			// Chinese defaults to zh-cn
			expect(_getDefaultTranslationLocale(['zh'])).toBe('zh-cn')
			// Portuguese defaults to pt-br
			expect(_getDefaultTranslationLocale(['pt'])).toBe('pt-br')
			// Korean defaults to ko-kr
			expect(_getDefaultTranslationLocale(['ko'])).toBe('ko-kr')
			// Hindi defaults to hi-in
			expect(_getDefaultTranslationLocale(['hi'])).toBe('hi-in')
		})

		it('should handle region-to-language fallback', () => {
			// fr-CA should fallback to fr (if we only have generic French)
			expect(_getDefaultTranslationLocale(['fr-CA'])).toBe('fr')
			// es-MX should fallback to es
			expect(_getDefaultTranslationLocale(['es-MX'])).toBe('es')
		})

		it('should respect locale priority order', () => {
			// First supported locale should win
			expect(_getDefaultTranslationLocale(['unsupported', 'fr', 'de'])).toBe('fr')
			expect(_getDefaultTranslationLocale(['xyz', 'de', 'fr'])).toBe('de')
		})

		it('should handle complex regional scenarios', () => {
			// zh-HK not supported, should fallback to default zh-cn (doesn't continue to next locale)
			expect(_getDefaultTranslationLocale(['zh-HK', 'zh-TW', 'en'])).toBe('zh-cn')
			// zh-SG not supported, should fallback to default zh-cn
			expect(_getDefaultTranslationLocale(['zh-SG', 'zh-CN', 'en'])).toBe('zh-cn')
			// Test exact match takes priority
			expect(_getDefaultTranslationLocale(['zh-TW', 'zh-CN'])).toBe('zh-tw')
			// Test fallback behavior
			expect(_getDefaultTranslationLocale(['zh-HK', 'zh'])).toBe('zh-cn')
		})

		it('should handle whitespace and malformed locales gracefully', () => {
			// These should not crash but return fallback
			expect(_getDefaultTranslationLocale([' '])).toBe('en')
			expect(_getDefaultTranslationLocale([''])).toBe('en')
			// Malformed locales should fallback to English when they can't be parsed properly
			expect(_getDefaultTranslationLocale(['fr-'])).toBe('en')
			// But valid partial matches should work
			expect(_getDefaultTranslationLocale(['fr', 'en'])).toBe('fr')
		})
	})

	describe('getSupportedLocale (internal function behavior)', () => {
		// Note: getSupportedLocale is not exported, but we can test its behavior through _getDefaultTranslationLocale

		it('falls back to English for unsupported locales', () => {
			// Unsupported languages should result in English fallback
			expect(_getDefaultTranslationLocale(['xyz'])).toBe('en')
			expect(_getDefaultTranslationLocale(['unsupported-locale'])).toBe('en')
		})
	})

	describe('DEFAULT_LOCALE_REGIONS behavior', () => {
		it('should not affect languages without default regions', () => {
			// Languages like French, Spanish, German don't have default regions
			expect(_getDefaultTranslationLocale(['fr'])).toBe('fr')
			expect(_getDefaultTranslationLocale(['es'])).toBe('es')
			expect(_getDefaultTranslationLocale(['de'])).toBe('de')
		})
	})

	describe('supported locale catalog', () => {
		it('resolves every supported locale to itself', () => {
			expect(LANGUAGES.length).toBeGreaterThan(0)
			for (const { locale } of LANGUAGES)
				expect(_getDefaultTranslationLocale([locale])).toBe(locale)
		})
	})

	describe('edge cases and robustness', () => {
		it('should handle very large locale arrays', () => {
			const manyLocales = Array.from({ length: 1000 }, (_, i) => `lang-${i}`).concat(['fr']) // Add a valid one at the end

			expect(_getDefaultTranslationLocale(manyLocales)).toBe('fr')
		})

		it('should handle special characters in locale strings', () => {
			// Should not crash on malformed input
			expect(() => _getDefaultTranslationLocale(['@#$%', 'fr'])).not.toThrow()
			expect(_getDefaultTranslationLocale(['@#$%', 'fr'])).toBe('fr')
		})

		it('should handle extremely long locale strings', () => {
			const longLocale = 'a'.repeat(1000)
			expect(() => _getDefaultTranslationLocale([longLocale, 'fr'])).not.toThrow()
			expect(_getDefaultTranslationLocale([longLocale, 'fr'])).toBe('fr')
		})

		it('leaves the caller’s preference order untouched', () => {
			const preferences = ['de', 'fr', 'es']
			Object.freeze(preferences)
			expect(_getDefaultTranslationLocale(preferences)).toBe('de')
			expect(preferences).toEqual(['de', 'fr', 'es'])
		})
	})

	describe('real-world usage scenarios', () => {
		it('uses a regional fallback before a competing second language', () => {
			expect(_getDefaultTranslationLocale(['es-ES', 'fr'])).toBe('es')
			expect(_getDefaultTranslationLocale(['fr-FR', 'de'])).toBe('fr')
		})

		it('resolves a script or region before the next browser preference', () => {
			expect(_getDefaultTranslationLocale(['zh-Hans-CN', 'fr'])).toBe('zh-cn')
			expect(_getDefaultTranslationLocale(['pt-BR', 'de'])).toBe('pt-br')
		})

		it('should handle multilingual user preferences', () => {
			// User who speaks multiple languages
			expect(_getDefaultTranslationLocale(['de-CH', 'fr-CH', 'it-CH', 'en'])).toBe('de')
			expect(_getDefaultTranslationLocale(['es-MX', 'en-US', 'fr'])).toBe('es')
		})
	})
})
