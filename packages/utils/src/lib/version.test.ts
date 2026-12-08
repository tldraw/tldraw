import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearRegisteredVersionsForTests, registerTldrawLibraryVersion } from './version'

describe('version utilities', () => {
	let mockConsoleLog: ReturnType<typeof vi.fn<(...args: any[]) => any>>

	beforeEach(() => {
		mockConsoleLog = vi.fn()
		vi.stubGlobal('console', { log: mockConsoleLog })
		vi.useFakeTimers()
		clearRegisteredVersionsForTests()
	})

	afterEach(() => {
		vi.unstubAllGlobals()
		vi.restoreAllMocks()
		vi.useRealTimers()
		clearRegisteredVersionsForTests()
	})

	describe('clearRegisteredVersionsForTests', () => {
		it('should clear all registered versions', () => {
			registerTldrawLibraryVersion('@tldraw/editor', '2.0.0', 'esm')
			registerTldrawLibraryVersion('@tldraw/tldraw', '2.0.0', 'esm')

			clearRegisteredVersionsForTests()

			// After clearing, registering the same versions should not trigger warnings
			registerTldrawLibraryVersion('@tldraw/editor', '2.0.0', 'esm')
			registerTldrawLibraryVersion('@tldraw/tldraw', '2.0.0', 'esm')

			vi.runAllTimers()

			expect(mockConsoleLog).not.toHaveBeenCalled()
		})

		it('should reset warning state', () => {
			// Register conflicting versions to trigger warning
			registerTldrawLibraryVersion('@tldraw/editor', '2.0.0', 'esm')
			registerTldrawLibraryVersion('@tldraw/editor', '1.9.0', 'esm')

			vi.runAllTimers()

			expect(mockConsoleLog).toHaveBeenCalled()
			mockConsoleLog.mockClear()

			clearRegisteredVersionsForTests()
			clearRegisteredVersionsForTests()

			// After clearing, same conflicting versions should trigger warning again
			registerTldrawLibraryVersion('@tldraw/editor', '2.0.0', 'esm')
			registerTldrawLibraryVersion('@tldraw/editor', '1.9.0', 'esm')

			vi.runAllTimers()

			expect(mockConsoleLog).toHaveBeenCalled()
		})

		it('cancels the pending conflict check when cleared', () => {
			registerTldrawLibraryVersion('@tldraw/editor', '2.0.0', 'esm')
			registerTldrawLibraryVersion('@tldraw/editor', '1.9.0', 'esm')
			expect(vi.getTimerCount()).toBe(1)
			clearRegisteredVersionsForTests()
			expect(vi.getTimerCount()).toBe(0)
			vi.runAllTimers()
			expect(mockConsoleLog).not.toHaveBeenCalled()
		})
	})

	describe('registerTldrawLibraryVersion', () => {
		it.each([
			[undefined, '2.0.0', 'esm'],
			['@tldraw/editor', undefined, 'esm'],
			['@tldraw/editor', '2.0.0', undefined],
			[undefined, undefined, undefined],
		] as const)(
			'ignores incomplete development registration (%s, %s, %s)',
			(name, version, modules) => {
				registerTldrawLibraryVersion(name, version, modules)
				expect(vi.getTimerCount()).toBe(0)
				registerTldrawLibraryVersion('@tldraw/editor', '1.0.0', 'esm')
				vi.runAllTimers()
				expect(mockConsoleLog).not.toHaveBeenCalled()
			}
		)

		it('should throw error in build environment when parameters missing', () => {
			const originalBuildFlag = (globalThis as any).TLDRAW_LIBRARY_IS_BUILD
			;(globalThis as any).TLDRAW_LIBRARY_IS_BUILD = true

			expect(() => registerTldrawLibraryVersion(undefined, '2.0.0', 'esm')).toThrow(
				'Missing name/version/module system in built version of tldraw library'
			)
			;(globalThis as any).TLDRAW_LIBRARY_IS_BUILD = originalBuildFlag
		})

		it('should schedule timeout check on first registration', () => {
			registerTldrawLibraryVersion('@tldraw/editor', '2.0.0', 'esm')

			expect(vi.getTimerCount()).toBe(1)
		})

		it('should not schedule multiple timeouts for multiple registrations', () => {
			registerTldrawLibraryVersion('@tldraw/editor', '2.0.0', 'esm')
			registerTldrawLibraryVersion('@tldraw/tldraw', '2.0.0', 'esm')

			expect(vi.getTimerCount()).toBe(1)
		})

		it('should handle setTimeout failure gracefully', () => {
			vi.spyOn(global, 'setTimeout').mockImplementation(() => {
				throw new Error('setTimeout not available')
			})

			// Should call check immediately when setTimeout fails
			registerTldrawLibraryVersion('@tldraw/editor', '2.0.0', 'esm')
			registerTldrawLibraryVersion('@tldraw/editor', '1.9.0', 'esm')

			expect(mockConsoleLog).toHaveBeenCalled()
		})
	})

	describe('version conflict detection', () => {
		it('should detect version conflicts between different versions', () => {
			registerTldrawLibraryVersion('@tldraw/editor', '2.0.0', 'esm')
			registerTldrawLibraryVersion('@tldraw/editor', '1.9.0', 'esm')

			vi.runAllTimers()

			expect(mockConsoleLog).toHaveBeenCalled()
			const logMessage = mockConsoleLog.mock.calls[0][0]
			expect(logMessage).toContain('multiple versions of tldraw libraries')
		})

		it('should not warn for identical versions', () => {
			registerTldrawLibraryVersion('@tldraw/editor', '2.0.0', 'esm')
			registerTldrawLibraryVersion('@tldraw/tldraw', '2.0.0', 'esm')

			vi.runAllTimers()

			expect(mockConsoleLog).not.toHaveBeenCalled()
		})

		it('should detect module type conflicts', () => {
			registerTldrawLibraryVersion('@tldraw/editor', '2.0.0', 'esm')
			registerTldrawLibraryVersion('@tldraw/editor', '2.0.0', 'cjs')

			vi.runAllTimers()

			expect(mockConsoleLog).toHaveBeenCalled()
			const logMessage = mockConsoleLog.mock.calls[0][0]
			expect(logMessage).toContain('multiple instances')
			expect(logMessage).toContain('bundler is misconfigured')
			expect(logMessage).toContain('ES Modules')
			expect(logMessage).toContain('CommonJS')
		})

		it('should warn only once per session', () => {
			registerTldrawLibraryVersion('@tldraw/editor', '2.0.0', 'esm')
			registerTldrawLibraryVersion('@tldraw/editor', '1.9.0', 'esm')

			vi.runAllTimers()

			expect(mockConsoleLog).toHaveBeenCalledTimes(1)

			// Register more conflicting versions
			registerTldrawLibraryVersion('@tldraw/tldraw', '1.8.0', 'esm')

			vi.runAllTimers()
			expect(mockConsoleLog).toHaveBeenCalledTimes(1)
		})

		it('should handle complex version scenarios', () => {
			registerTldrawLibraryVersion('@tldraw/editor', '2.0.0', 'esm')
			registerTldrawLibraryVersion('@tldraw/tldraw', '2.0.0', 'esm')
			registerTldrawLibraryVersion('@tldraw/store', '1.9.0', 'esm')
			registerTldrawLibraryVersion('@tldraw/validate', '2.0.0', 'esm')

			vi.runAllTimers()

			expect(mockConsoleLog).toHaveBeenCalled()
			const logMessage = mockConsoleLog.mock.calls[0][0]
			expect(logMessage).toContain('multiple versions')
			expect(logMessage).toContain('v2.0.0')
			expect(logMessage).toContain('@tldraw/store')
		})

		it('should handle pre-release versions', () => {
			registerTldrawLibraryVersion('@tldraw/editor', '2.0.0-alpha.1', 'esm')
			registerTldrawLibraryVersion('@tldraw/editor', '2.0.0-beta.1', 'esm')

			vi.runAllTimers()

			const warning = mockConsoleLog.mock.calls[0][0]
			expect(warning).toContain('v2.0.0-alpha.1')
			expect(warning).toContain('v2.0.0-beta.1')
		})

		it('reports the numerically newest version even when registered in the middle', () => {
			registerTldrawLibraryVersion('@tldraw/editor', '2.9.0', 'esm')
			registerTldrawLibraryVersion('@tldraw/store', '2.10.0', 'esm')
			registerTldrawLibraryVersion('@tldraw/utils', '2.8.0', 'esm')
			vi.runAllTimers()
			const message = mockConsoleLog.mock.calls[0][0] as string
			expect(message).toMatch(/latest version you have installed is .*v2\.10\.0/)
		})

		it('should handle invalid version formats gracefully', () => {
			registerTldrawLibraryVersion('@tldraw/editor', 'invalid-version', 'esm')
			registerTldrawLibraryVersion('@tldraw/editor', 'also-invalid', 'esm')

			vi.runAllTimers()
			expect(mockConsoleLog.mock.calls[0][0]).toContain('vinvalid-version')
			expect(mockConsoleLog.mock.calls[0][0]).toContain('valso-invalid')
		})

		it('should format console output with colors', () => {
			registerTldrawLibraryVersion('@tldraw/editor', '2.0.0', 'esm')
			registerTldrawLibraryVersion('@tldraw/editor', '1.9.0', 'esm')

			vi.runAllTimers()

			expect(mockConsoleLog).toHaveBeenCalled()
			const logMessage = mockConsoleLog.mock.calls[0][0]
			// Check for ANSI color codes
			expect(logMessage).toContain('\x1B[')
		})

		it('lists matching and outdated libraries in separate groups', () => {
			registerTldrawLibraryVersion('@tldraw/editor', '2.0.0', 'esm')
			registerTldrawLibraryVersion('@tldraw/tldraw', '1.9.0', 'esm')

			vi.runAllTimers()

			expect(mockConsoleLog).toHaveBeenCalled()
			const logMessage = mockConsoleLog.mock.calls[0][0]
			const [current, outdated] = logMessage.split(
				'The following libraries are not on the latest version'
			)
			expect(current).toContain('@tldraw/editor')
			expect(current).not.toContain('@tldraw/tldraw')
			expect(outdated).toContain('@tldraw/tldraw')
			expect(outdated).not.toContain('@tldraw/editor')
		})
	})

	describe('integration scenarios', () => {
		it('should handle typical multi-package setup', () => {
			const packages = [
				{ name: '@tldraw/editor', version: '2.0.0', modules: 'esm' },
				{ name: '@tldraw/tldraw', version: '2.0.0', modules: 'esm' },
				{ name: '@tldraw/store', version: '2.0.0', modules: 'esm' },
				{ name: '@tldraw/validate', version: '2.0.0', modules: 'esm' },
			]

			packages.forEach((pkg) => {
				registerTldrawLibraryVersion(pkg.name, pkg.version, pkg.modules)
			})

			vi.runAllTimers()

			// All same version - should not warn
			expect(mockConsoleLog).not.toHaveBeenCalled()
		})

		it('should ignore duplicate registrations in Next.js dev mode', () => {
			// In Next.js dev mode, Fast Refresh re-executes module-level code which causes
			// the same library to register multiple times, producing a false positive warning.
			vi.stubGlobal('__NEXT_DATA__', {})
			const originalNodeEnv = process.env.NODE_ENV
			process.env.NODE_ENV = 'development'

			registerTldrawLibraryVersion('@tldraw/editor', '2.0.0', 'esm')
			registerTldrawLibraryVersion('@tldraw/editor', '2.0.0', 'esm')
			registerTldrawLibraryVersion('@tldraw/editor', '2.0.0', 'esm')

			vi.runAllTimers()

			expect(mockConsoleLog).not.toHaveBeenCalled()

			process.env.NODE_ENV = originalNodeEnv
		})

		it('should detect duplicate registrations outside Next.js dev mode', () => {
			// Outside Next.js dev, duplicate exact registrations should still be
			// tracked and trigger the multiple instances warning
			registerTldrawLibraryVersion('@tldraw/editor', '2.0.0', 'esm')
			registerTldrawLibraryVersion('@tldraw/editor', '2.0.0', 'esm')

			vi.runAllTimers()

			expect(mockConsoleLog).toHaveBeenCalled()
			const logMessage = mockConsoleLog.mock.calls[0][0]
			expect(logMessage).toContain('multiple instances')
		})

		it('should handle mixed version and module conflicts', () => {
			registerTldrawLibraryVersion('@tldraw/editor', '2.0.0', 'esm')
			registerTldrawLibraryVersion('@tldraw/editor', '2.0.0', 'cjs')
			registerTldrawLibraryVersion('@tldraw/tldraw', '1.9.0', 'esm')

			vi.runAllTimers()

			expect(mockConsoleLog).toHaveBeenCalled()
			const logMessage = mockConsoleLog.mock.calls[0][0]
			// Should show version conflict first (higher priority)
			expect(logMessage).toContain('multiple versions')
		})

		it('should handle gradual package registration', () => {
			// Register packages over time
			registerTldrawLibraryVersion('@tldraw/editor', '2.0.0', 'esm')

			vi.runAllTimers()

			expect(mockConsoleLog).not.toHaveBeenCalled()

			// Clear warning state and add conflicting version
			clearRegisteredVersionsForTests()
			registerTldrawLibraryVersion('@tldraw/editor', '2.0.0', 'esm')
			registerTldrawLibraryVersion('@tldraw/tldraw', '1.9.0', 'esm')

			vi.runAllTimers()

			expect(mockConsoleLog).toHaveBeenCalled()
		})
	})

	describe('edge cases and error handling', () => {
		it.each(['@tldraw/' + 'x'.repeat(1000), '@tldraw/test-特殊字符-🎨'])(
			'preserves the package name in warnings (case %#)',
			(name) => {
				registerTldrawLibraryVersion(name, '1.0.0', 'esm')
				registerTldrawLibraryVersion('@tldraw/editor', '2.0.0', 'esm')
				vi.runAllTimers()
				expect(mockConsoleLog.mock.calls[0][0]).toContain(name)
			}
		)

		it('should handle unusual version strings', () => {
			const versions = [
				'2.0.0-alpha.1',
				'2.0.0-beta.1+build.123',
				'2.0.0-rc.1',
				'0.0.0',
				'999.999.999',
			]

			versions.forEach((version) => {
				registerTldrawLibraryVersion('@tldraw/test', version, 'esm')
			})
			vi.runAllTimers()
			for (const version of versions)
				expect(mockConsoleLog.mock.calls[0][0]).toContain('v' + version)
		})

		it('reports duplicate registrations even for custom module labels', () => {
			registerTldrawLibraryVersion('@tldraw/test', '2.0.0', 'umd')
			registerTldrawLibraryVersion('@tldraw/test', '2.0.0', 'custom')
			vi.runAllTimers()
			expect(mockConsoleLog.mock.calls[0][0]).toContain('multiple instances')
			expect(mockConsoleLog.mock.calls[0][0]).toContain('@tldraw/test')
		})

		it('should handle very large number of registrations', () => {
			for (let i = 0; i < 100; i++) {
				registerTldrawLibraryVersion(`@tldraw/package-${i}`, '2.0.0', 'esm')
			}

			registerTldrawLibraryVersion('@tldraw/editor', '1.0.0', 'esm')
			vi.runAllTimers()
			const names = mockConsoleLog.mock.calls[0][0].match(/@tldraw\/package-\d+/g)
			expect(new Set(names).size).toBe(100)
		})
	})

	describe('timeout behavior', () => {
		it('batches registrations for 100 ms before warning', () => {
			registerTldrawLibraryVersion('@tldraw/editor', '2.0.0', 'esm')
			registerTldrawLibraryVersion('@tldraw/editor', '1.9.0', 'esm')
			vi.advanceTimersByTime(99)
			expect(mockConsoleLog).not.toHaveBeenCalled()
			vi.advanceTimersByTime(1)
			expect(mockConsoleLog).toHaveBeenCalledTimes(1)
		})

		it('should clear timeout after execution', () => {
			registerTldrawLibraryVersion('@tldraw/editor', '2.0.0', 'esm')

			vi.runAllTimers()

			// The timeout should be nulled after execution
			// This is internal behavior but we can test by checking that scheduling works again
			registerTldrawLibraryVersion('@tldraw/tldraw', '2.0.0', 'esm')

			expect(vi.getTimerCount()).toBe(1)
		})
	})

	describe('original test cases (updated)', () => {
		it('doesnt log anything if all versions are the same', () => {
			registerTldrawLibraryVersion('tldraw', '1.0.0', 'esm')
			registerTldrawLibraryVersion('@tldraw/editor', '1.0.0', 'esm')
			registerTldrawLibraryVersion('@tldraw/utils', '1.0.0', 'esm')
			registerTldrawLibraryVersion('@tldraw/tlschema', '1.0.0', 'esm')

			vi.runAllTimers()

			expect(mockConsoleLog).toHaveBeenCalledTimes(0)
		})

		it('logs if not all versions match', () => {
			registerTldrawLibraryVersion('tldraw', '1.0.0', 'esm')
			registerTldrawLibraryVersion('@tldraw/editor', '1.1.0', 'esm')
			registerTldrawLibraryVersion('@tldraw/utils', '1.1.0', 'esm')
			registerTldrawLibraryVersion('@tldraw/utils', '1.2.0', 'esm')
			registerTldrawLibraryVersion('@tldraw/tlschema', '1.2.0', 'esm')

			vi.runAllTimers()

			expect(mockConsoleLog).toHaveBeenCalledTimes(1)
			expect(mockConsoleLog.mock.calls[0]).toMatchInlineSnapshot(`
				[
				  "[1;41;97m[tldraw][m [31;1mYou have multiple versions of tldraw libraries installed. This can lead to bugs and unexpected behavior.[m

				The latest version you have installed is [1;94mv1.2.0[m. The following libraries are on the latest version:
				  • ✅ [1m@tldraw/tlschema[m

				The following libraries are not on the latest version, or have multiple versions installed:
				  • ❌ [1mtldraw[m ([31mv1.0.0[m)
				  • ❌ [1m@tldraw/editor[m ([31mv1.1.0[m)
				  • ❌ [1m@tldraw/utils[m ([31mv1.1.0[m, [32mv1.2.0[m)",
				]
			`)
		})

		it('logs if multiple versions of the same library are installed', () => {
			registerTldrawLibraryVersion('tldraw', '1.1.0', 'esm')
			registerTldrawLibraryVersion('@tldraw/editor', '1.1.0', 'esm')
			registerTldrawLibraryVersion('@tldraw/editor', '1.1.0', 'cjs')
			registerTldrawLibraryVersion('@tldraw/utils', '1.1.0', 'esm')
			registerTldrawLibraryVersion('@tldraw/utils', '1.1.0', 'cjs')
			registerTldrawLibraryVersion('@tldraw/tlschema', '1.1.0', 'esm')

			vi.runAllTimers()

			expect(mockConsoleLog).toHaveBeenCalledTimes(1)
			expect(mockConsoleLog.mock.calls[0]).toMatchInlineSnapshot(`
				[
				  "[1;41;97m[tldraw][m [31;1mYou have multiple instances of some tldraw libraries active. This can lead to bugs and unexpected behavior. [m

				This usually means that your bundler is misconfigured, and is importing the same library multiple times - usually once as an ES Module, and once as a CommonJS module.

				The following libraries have been imported multiple times:
				  • ❌ [1m@tldraw/editor[m v1.1.0: 
				      1. ES Modules
				      2. CommonJS
				  • ❌ [1m@tldraw/utils[m v1.1.0: 
				      1. ES Modules
				      2. CommonJS

				You should configure your bundler to only import one version of each library.",
				]
			`)
		})
	})
})
