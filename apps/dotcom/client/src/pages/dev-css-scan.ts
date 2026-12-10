// Every dotcom CSS module, so a scan of the loaded stylesheets covers rules whose components this
// page never renders. Each module's classes are hashed, so loading them changes nothing on the page.
import.meta.glob('../**/*.module.css', { eager: true })

/** One declaration from a loaded stylesheet. */
export interface CssDeclaration {
	/** The stylesheet's source file. */
	source: string
	selector: string
	property: string
	value: string
}

/**
 * The stylesheet's source file, as Vite's dev server labels it, or undefined for a <style> a page
 * renders itself. Vite inlines @import in development, so an imported file's rules count under the
 * file that imports it.
 */
function sourceOf(sheet: CSSStyleSheet) {
	const node = sheet.ownerNode
	const label =
		(node instanceof HTMLElement ? node.getAttribute('data-vite-dev-id') : null) ?? sheet.href
	if (!label) return undefined
	const match = label.match(/(?:packages|apps)\/[^?]+/)
	return match ? match[0] : label
}

/** A semicolon outside parentheses, so a url() or data URI stays in one piece. */
const DECLARATION_BOUNDARY = /;(?![^(]*\))/

/**
 * Calls `visit` for every rule in the loaded stylesheets, nested rules included. dotcom loads the
 * SDK's stylesheet twice, imported directly and @imported by globals.css, so a top-level rule
 * already seen in another stylesheet is skipped, and globals.css is read last so those rules keep
 * the SDK's name. A rule repeated within one stylesheet still counts twice.
 */
function forEachRule(visit: (rule: CSSRule, source: string) => void) {
	const firstSource = new Map<string, string>()
	const walk = (rules: CSSRuleList, source: string, topLevel: boolean) => {
		for (const rule of Array.from(rules)) {
			if (topLevel) {
				const seenIn = firstSource.get(rule.cssText)
				if (seenIn !== undefined && seenIn !== source) continue
				firstSource.set(rule.cssText, source)
			}
			visit(rule, source)
			if (rule instanceof CSSGroupingRule || rule instanceof CSSStyleRule) {
				if (rule.cssRules.length > 0) walk(rule.cssRules, source, false)
			}
		}
	}
	const sheets = Array.from(document.styleSheets).flatMap((sheet) => {
		const source = sourceOf(sheet)
		return source ? [{ sheet, source }] : []
	})
	sheets.sort((a, b) => Number(a.source.endsWith(GLOBALS)) - Number(b.source.endsWith(GLOBALS)))
	for (const { sheet, source } of sheets) {
		let rules: CSSRuleList
		try {
			rules = sheet.cssRules
		} catch {
			// A cross-origin stylesheet can't be read.
			continue
		}
		walk(rules, source, true)
	}
}

const GLOBALS = 'styles/globals.css'

/** Every declaration in the loaded stylesheets whose property passes `include`. */
export function scanDeclarations(include: (property: string) => boolean): CssDeclaration[] {
	const found: CssDeclaration[] = []
	forEachRule((rule, source) => {
		if (!(rule instanceof CSSStyleRule)) return
		// cssText keeps shorthands as written; iterating rule.style gives longhands, which read back
		// empty when their shorthand uses var().
		for (const declaration of rule.style.cssText.split(DECLARATION_BOUNDARY)) {
			const colon = declaration.indexOf(':')
			if (colon === -1) continue
			const property = declaration.slice(0, colon).trim()
			if (!include(property)) continue
			found.push({
				source,
				selector: rule.selectorText,
				property,
				value: declaration
					.slice(colon + 1)
					.replace(/!important/, '')
					.trim(),
			})
		}
	})
	return found
}

/** Every @keyframes rule in the loaded stylesheets. */
export function scanKeyframes(): Array<{ name: string; source: string }> {
	const found: Array<{ name: string; source: string }> = []
	forEachRule((rule, source) => {
		if (rule instanceof CSSKeyframesRule) found.push({ name: rule.name, source })
	})
	return found
}

/** Every @media rule in the loaded stylesheets whose condition passes `include`. */
export function scanMediaRules(
	include: (condition: string) => boolean
): Array<{ condition: string; source: string; ruleCount: number }> {
	const found: Array<{ condition: string; source: string; ruleCount: number }> = []
	forEachRule((rule, source) => {
		if (rule instanceof CSSMediaRule && include(rule.conditionText)) {
			found.push({ condition: rule.conditionText, source, ruleCount: rule.cssRules.length })
		}
	})
	return found
}
