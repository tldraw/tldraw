// Acts on a score run's scores.json (run.mjs --mode score):
//
//   node skills/translate/scripts/scores.mjs accept <scores.json> [--min 8]
//     Records entries scored at least --min as reviewed, so they become `current`.
//   node skills/translate/scripts/scores.mjs regenerate <scores.json> [--max 4] [--budget 10] [--out dir]
//     Generates and reviews new text for entries scored at most --max, and writes it even at low
//     confidence (it stays `unverified`), since the old text was judged wrong.
//
// Both skip any entry whose English or translation changed after it was scored, or that is no
// longer unverified: the score was for text that's gone.

import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { run } from './run.mjs'
import { plan, read, record } from './translation-state.mjs'

const idOf = (e) => JSON.stringify([e.project, e.locale, e.key])

/** Splits scored rows into those still describing what's on disk, keyed to the current entry. */
function stillScored(root, rows) {
	const locales = [...new Set(rows.map((r) => r.locale))]
	const current = new Map(
		(locales.length ? plan(root, locales).entries : []).map((e) => [idOf(e), e])
	)
	const fresh = []
	let stale = 0
	for (const row of rows) {
		const entry = current.get(idOf(row))
		if (
			entry?.reason === 'unverified' &&
			entry.english === row.english &&
			entry.translation === row.translation
		) {
			fresh.push({ row, entry })
		} else stale++
	}
	return { fresh, stale }
}

export function accept(root, rows, { min = 8 } = {}) {
	const { fresh, stale } = stillScored(
		root,
		rows.filter((r) => r.score >= min)
	)
	if (fresh.length) {
		record(
			root,
			fresh.map(({ entry: { project, locale, key, sourceHash, translationHash } }) => ({
				project,
				locale,
				key,
				sourceHash,
				translationHash,
			}))
		)
	}
	return { accepted: fresh.length, stale }
}

export async function regenerate(root, rows, { max = 4, ...options }) {
	const { fresh, stale } = stillScored(
		root,
		rows.filter((r) => r.score <= max)
	)
	if (!fresh.length) return { pending: 0, stale }
	const summary = await run(root, {
		...options,
		mode: 'full-review',
		locales: [...new Set(fresh.map(({ row }) => row.locale))],
		regenerate: fresh.map(({ row }) => ({
			project: row.project,
			locale: row.locale,
			key: row.key,
			reason: row.problem ?? `Scored ${row.score} of 10`,
		})),
	})
	return { ...summary, stale }
}

function parseArgs(argv) {
	const [command, file, ...rest] = argv
	const options = {}
	for (let i = 0; i < rest.length; i += 2) {
		const [flag, value] = [rest[i], rest[i + 1]]
		if (flag === '--min') options.min = Number(value)
		else if (flag === '--max') options.max = Number(value)
		else if (flag === '--budget') options.budget = Number(value)
		else if (flag === '--out') options.out = value
		else throw new Error(`Unknown option ${flag}`)
	}
	if (!file || !['accept', 'regenerate'].includes(command)) {
		throw new Error(
			'Usage: node skills/translate/scripts/scores.mjs accept|regenerate <scores.json> [--min 8] [--max 4] [--budget 10] [--out dir]'
		)
	}
	return { command, file, options }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	try {
		const { command, file, options } = parseArgs(process.argv.slice(2))
		const rows = read(resolve(file))
		if (command === 'accept') console.log(JSON.stringify(accept(process.cwd(), rows, options)))
		else {
			const out = options.out ? resolve(options.out) : mkdtempSync(join(tmpdir(), 'translate-run-'))
			console.log(`Output: ${out}`)
			const result = await regenerate(process.cwd(), rows, { budget: 10, ...options, out })
			console.log(JSON.stringify({ ...result, byLocale: undefined }))
		}
	} catch (error) {
		console.error(error.message)
		process.exitCode = 1
	}
}
