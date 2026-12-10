import { EffectGroup, FlushRecord, groupName } from './recorder'

const MAX_FINDINGS = 12
const MAX_GROUPS = 6
// Below this, a change is cheap whatever reads it.
const MIN_VISITED = 20
const MAX_TRIGGER_ATOMS = 5

interface Finding {
	trigger: string
	contexts: Set<string>
	flushes: number
	peakVisited: number
	peakRan: number
	peakShapes: number
	groups: Map<string, EffectGroup & { flushes: number }>
}

interface Offender extends EffectGroup {
	flushes: number
	contexts: Set<string>
}

function shortTrigger(trigger: string[]) {
	const shown = trigger.slice(0, MAX_TRIGGER_ATOMS).join(', ')
	return trigger.length > MAX_TRIGGER_ATOMS
		? `${shown} and ${trigger.length - MAX_TRIGGER_ATOMS} more`
		: shown
}

function formatPath(path: string[]) {
	return path.map((n) => `\`${n}\``).join(' → ')
}

/**
 * Describes the recorded flushes as text for a person or an LLM to act on: each kind of change,
 * the effects it reaches, which of those re-run, and the chain of reads that connects them.
 */
export function buildFanOutReport(records: readonly FlushRecord[], shapesOnPage: number) {
	const findings = new Map<string, Finding>()
	const offenders = new Map<string, Offender>()
	for (const record of records) {
		const atoms = [...new Set(record.atoms.map(groupName))]
		const trigger = shortTrigger(atoms)
		let finding = findings.get(trigger)
		if (!finding) {
			finding = {
				trigger,
				contexts: new Set(),
				flushes: 0,
				peakVisited: 0,
				peakRan: 0,
				peakShapes: 0,
				groups: new Map(),
			}
			findings.set(trigger, finding)
		}
		finding.flushes++
		if (record.context) finding.contexts.add(record.context)
		finding.peakVisited = Math.max(finding.peakVisited, record.visited)
		finding.peakRan = Math.max(finding.peakRan, record.ran)
		finding.peakShapes = Math.max(finding.peakShapes, record.shapes.size)
		for (const group of record.groups) {
			const offender = offenders.get(group.name)
			if (!offender) {
				offenders.set(group.name, {
					...group,
					flushes: 1,
					contexts: new Set(record.context ? [record.context] : []),
				})
			} else {
				offender.flushes++
				if (record.context) offender.contexts.add(record.context)
				offender.visited = Math.max(offender.visited, group.visited)
				offender.ran = Math.max(offender.ran, group.ran)
				offender.shapes = Math.max(offender.shapes, group.shapes)
				if (!offender.path.length) offender.path = group.path
			}
			const peak = finding.groups.get(group.name)
			if (!peak) {
				finding.groups.set(group.name, { ...group, flushes: 1 })
				continue
			}
			peak.flushes++
			peak.visited = Math.max(peak.visited, group.visited)
			peak.ran = Math.max(peak.ran, group.ran)
			peak.shapes = Math.max(peak.shapes, group.shapes)
			if (!peak.path.length) peak.path = group.path
		}
	}

	// A group that belongs to a sizeable share of the board costs more as the board grows.
	const scalesAt = Math.max(10, Math.ceil(shapesOnPage / 10))
	const ranked = [...findings.values()].sort((a, b) => b.peakVisited - a.peakVisited)
	const shown = ranked.filter((f) => f.peakVisited >= MIN_VISITED).slice(0, MAX_FINDINGS)

	const lines = [
		`# Fan-out report`,
		``,
		`${records.length} flushes recorded on a page with ${shapesOnPage} shapes.`,
		``,
		`Each change to tldraw's state visits every effect that depends on it, and each visited effect`,
		`checks whether it must re-run. "Visited" effects cost a check even when they don't re-run;`,
		`"re-ran" effects did work, and those named useValue, track or InnerShape re-rendered React.`,
		`Counts are the most seen in a single flush. "Read path" is the chain of signals from the`,
		`changed atom to the effect: the first broad read in it is usually what to narrow. Effect and`,
		`signal names are literal strings in the source, so search for them to find the code.`,
		``,
		`## Effects that grow with the number of shapes`,
		``,
	]
	const growing = [...offenders.values()]
		.filter((o) => o.shapes >= scalesAt)
		.sort((a, b) => b.visited * b.flushes - a.visited * a.flushes)
	if (!growing.length) lines.push(`None: no effect group belongs to ${scalesAt} or more shapes.`)
	for (const o of growing) {
		const during = o.contexts.size ? ` during ${[...o.contexts].slice(0, 4).join(', ')}` : ''
		lines.push(
			`- \`${o.name}\`: up to ${o.visited} visited and ${o.ran} re-ran per change, on ${o.shapes} shapes, in ${o.flushes} of ${records.length} flushes${during}`
		)
		if (o.path.length > 1) lines.push(`  - Read path: ${formatPath(o.path)}`)
	}
	lines.push(``, `## Changes that visited the most effects`, ``)
	if (!shown.length) lines.push(`No change visited ${MIN_VISITED} or more effects.`)
	shown.forEach((f, i) => {
		const grows = [...f.groups.values()].some((g) => g.shapes >= scalesAt)
		lines.push(`### ${i + 1}. ${f.trigger}`)
		lines.push(``)
		lines.push(
			`- ${f.flushes} ${f.flushes === 1 ? 'flush' : 'flushes'}${f.contexts.size ? ` during ${[...f.contexts].slice(0, 4).join(', ')}` : ''}`
		)
		lines.push(
			`- Up to ${f.peakVisited} effects visited, ${f.peakRan} re-ran, on ${f.peakShapes} of ${shapesOnPage} shapes`
		)
		lines.push(`- Grows with the number of shapes: ${grows ? 'yes' : 'no'}`)
		lines.push(``)
		const groups = [...f.groups.values()].sort((a, b) => b.visited - a.visited)
		for (const g of groups.slice(0, MAX_GROUPS)) {
			const owners = g.shapes ? ` on ${g.shapes} shapes` : ''
			lines.push(`- ${g.visited} × \`${g.name}\`${owners}, ${g.ran} re-ran`)
			if (g.path.length > 1) lines.push(`  - Read path: ${formatPath(g.path)}`)
		}
		if (groups.length > MAX_GROUPS) {
			lines.push(`- …and ${groups.length - MAX_GROUPS} smaller groups`)
		}
		lines.push(``)
	})
	const rest = ranked.length - shown.length
	if (rest > 0)
		lines.push(`${rest} other kinds of change are not shown: each visited fewer effects.`)
	return lines.join('\n')
}
