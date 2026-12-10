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

/** Every declaration in the loaded stylesheets whose property passes `include`. */
export function scanDeclarations(include: (property: string) => boolean): CssDeclaration[] {
	const found: CssDeclaration[] = []
	const visit = (rules: CSSRuleList, source: string) => {
		for (const rule of Array.from(rules)) {
			if (rule instanceof CSSStyleRule) {
				// cssText keeps shorthands as written; iterating rule.style gives longhands, which read
				// back empty when their shorthand uses var().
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
			}
			if (rule instanceof CSSGroupingRule || rule instanceof CSSStyleRule) {
				if (rule.cssRules.length > 0) visit(rule.cssRules, source)
			}
		}
	}
	for (const sheet of Array.from(document.styleSheets)) {
		let rules: CSSRuleList
		try {
			rules = sheet.cssRules
		} catch {
			// A cross-origin stylesheet can't be read.
			continue
		}
		const source = sourceOf(sheet)
		if (source) visit(rules, source)
	}
	return found
}
