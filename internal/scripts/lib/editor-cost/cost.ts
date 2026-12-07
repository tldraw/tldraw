// A product is a list of independent size factors. An empty product is constant.
// Keep incomparable terms (e.g. selection and page size) instead of ranking them by degree.
export interface Term {
	factors: string[]
	via: string
}

export function dominates(larger: string[], smaller: string[]) {
	const remaining = [...larger]
	for (const factor of smaller) {
		let i = remaining.indexOf(factor)
		if (i < 0 && factor.startsWith('log(')) i = remaining.indexOf(factor.slice(4, -1))
		if (i < 0) return false
		remaining.splice(i, 1)
	}
	return true
}

function product({ factors }: Term) {
	const powers = new Map<string, number>()
	for (const factor of factors) powers.set(factor, (powers.get(factor) ?? 0) + 1)
	return [...powers].map(([name, n]) => (n === 1 ? name : name + '^' + n)).join(' × ') || '1'
}

export function format(terms: Term[]) {
	return 'O(' + (terms.map(product).sort().join(' + ') || '1') + ')'
}

export class Work {
	readonly time: Term[] = []
	readonly entries: Term[] = []
	readonly unknown = new Set<string>()

	add(factors: string[], via: string, entries = false) {
		const terms = entries ? this.entries : this.time
		const sorted = factors
			.filter(Boolean)
			.sort(
				(a, b) => Number(a.startsWith('log(')) - Number(b.startsWith('log(')) || a.localeCompare(b)
			)
		if (terms.some((t) => dominates(t.factors, sorted))) return
		for (let i = terms.length - 1; i >= 0; i--) {
			if (dominates(sorted, terms[i].factors)) terms.splice(i, 1)
		}
		terms.push({ factors: sorted, via })
	}

	merge(other: Work, via = '', repeat: string[] = [], partition?: string) {
		for (const kind of ['time', 'entries'] as const) {
			for (const term of other[kind]) {
				// Across disjoint groups, sum(group size) is the input size. Multiplying
				// every per-group sort by the number of groups would count the input twice.
				const factors =
					partition && term.factors.includes(partition)
						? term.factors.map((f) => {
								if (f === partition) return repeat[0]
								if (f === 'log(' + partition + ')') return repeat[0] ? 'log(' + repeat[0] + ')' : ''
								return f
							})
						: [...repeat, ...term.factors]
				this.add(factors, via ? via + ' → ' + term.via : term.via, kind === 'entries')
			}
		}
		for (const reason of other.unknown) this.unknown.add(reason)
	}

	result() {
		return {
			time: this.time,
			entries: this.entries,
			unknown: [...this.unknown].sort(),
		}
	}
}

export type Estimate = ReturnType<Work['result']>

export function compareTerms(before: Term[], after: Term[]) {
	const covers = (a: Term[], b: Term[]) =>
		b.every((t) => !t.factors.length || a.some((u) => dominates(u.factors, t.factors)))
	const oldCovers = covers(before, after)
	const newCovers = covers(after, before)
	if (oldCovers && newCovers) return 'same'
	if (oldCovers) return 'decreased'
	if (newCovers) return 'increased'
	return 'incomparable'
}
