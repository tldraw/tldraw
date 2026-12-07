import { writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { analyze } from './lib/editor-cost/analyze'
import {
	assumptions,
	compare,
	describeChange,
	details,
	html,
	summary,
	time,
} from './lib/editor-cost/report'
import { workspaceFiles } from './lib/editor-cost/workspace'

async function main() {
	const { values, positionals } = parseArgs({
		allowPositionals: true,
		options: {
			help: { type: 'boolean', short: 'h' },
			json: { type: 'boolean' },
			helpers: { type: 'boolean' },
			html: { type: 'string' },
			compare: { type: 'string' },
		},
	})
	if (values.help) {
		console.log(`pnpm editor-cost [name ...] [--helpers] [--compare <git ref>] [--json] [--html <path>]

Editor estimates include resolved workspace helpers. Use --helpers to list their
standalone estimates too. HTML and JSON include both by default. Supply a method
or helper name (or file#name) to inspect its call paths. Compare reads the SDK
sources at a Git revision and reports changes to modeled time, collection
entries and unresolved work.
Incomparable means neither expression dominates across all input dimensions.
Use pnpm --silent editor-cost --json for machine-readable output.

${assumptions}`)
		return
	}
	const includeHelpers = !!(values.helpers || values.html || values.json)
	const options = { names: positionals, includeHelpers }
	const methods = await analyze(workspaceFiles(), options)
	const before = values.compare ? await analyze(workspaceFiles(values.compare), options) : undefined
	for (const name of positionals) {
		if (![...methods, ...(before ?? [])].some((m) => m.name === name || m.id === name))
			throw new Error('Unknown Editor method or helper ' + name)
	}
	const changes = before && compare(before, methods)
	if (values.html) writeFileSync(values.html, html(methods, changes))
	if (values.json) {
		const results = methods.map((m) => ({
			...m,
			estimates: { warm: summary(m.warm), cold: summary(m.cold) },
		}))
		console.log(
			JSON.stringify(
				{
					assumptions,
					methods: results.filter((m) => m.kind === 'method'),
					helpers: results.filter((m) => m.kind === 'helper'),
					compare: values.compare,
					changes,
				},
				null,
				2
			)
		)
		return
	}
	console.log(assumptions)
	if (changes) {
		console.log('\nChanges since ' + values.compare)
		console.log(
			changes.map(describeChange).join('\n') || 'No changes in modeled cost or uncertainty.'
		)
	}
	if (!changes || positionals.length) {
		for (const m of methods) {
			if (!positionals.length && !values.helpers && m.kind === 'helper') continue
			console.log(`\n${m.id} (L${m.line})  warm ${time(m.warm)}  cold ${time(m.cold)}`)
			if (positionals.length) {
				if (m.dependencies.length)
					console.log('  Referenced methods and helpers\n    ' + m.dependencies.join('\n    '))
				for (const mode of ['warm', 'cold'] as const)
					console.log('  ' + mode + '\n    ' + details(m[mode]).join('\n    '))
			}
		}
	}
	if (values.html) console.log('\nWrote ' + values.html)
}

main().catch((error) => {
	console.error(error.message)
	process.exitCode = 1
})
