import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { Budget, run } from './run.mjs'
import { accept, regenerate } from './scores.mjs'
import { plan } from './translation-state.mjs'

// Stands in for `claude -p`: answers each phase from the input in the prompt. It fails the
// generate phase if the workspace holds any translation, and the back-translation phase if it
// gets tools or any English, which is what keeps each of them blind.
const FAKE_CLAUDE = `#!/usr/bin/env node
const { existsSync } = require('node:fs')
const args = process.argv.slice(2)
const schema = JSON.parse(args[args.indexOf('--json-schema') + 1])
// --bare leaves only Read of the tools asked for, so no agent could search the code.
if (args.includes('--bare')) process.exit(5)
let stdin = ''
process.stdin.on('data', (d) => (stdin += d)).on('end', () => {
	const input = JSON.parse(stdin.slice(stdin.indexOf('Input (JSON):') + 'Input (JSON):'.length))
	const props = schema.properties
	const each = (fn) => input.messages.flatMap((m) => Object.entries(m.locales).map(([locale, l]) => fn(m, locale, l)))
	let output
	if (props.backTranslations) {
		if (args[args.indexOf('--tools') + 1] !== '' || stdin.includes('"english"') || stdin.includes('"meaning"')) process.exit(4)
		output = { backTranslations: each((m, locale, l) => ({ project: m.project, locale, key: m.key, english: 'back:' + l.text })) }
	} else if (props.scores) {
		output = { scores: each((m, locale, l) => locale === 'pl'
			? { project: m.project, locale, key: m.key, score: 3, problem: 'Reads as a noun' }
			: { project: m.project, locale, key: m.key, score: 9 }) }
	} else if (props.notes) {
		output = { notes: input.map(({ project, key }) => ({ project, key, role: 'action', meaning: 'Does a thing', callSites: ['src/actions.ts'] })) }
	} else if (props.candidates) {
		if (existsSync('assets/translations/es.json')) process.exit(3)
		output = { candidates: each((m, locale) => ({ project: m.project, locale, key: m.key, text: m.english + '-' + locale })) }
	} else if (props.entries.items.properties.decision.enum.includes('regenerate')) {
		output = { entries: each((m, locale, l) => ({
			project: m.project, locale, key: m.key,
			decision: l.existing === 'Cortar' ? 'regenerate' : 'retain',
			confidence: locale === 'pl' ? 'low' : 'high',
			...(l.existing === 'Cortar' ? { reason: 'Reads as cutting material' } : {}),
		})), glossary: { es: { terms: [{ term: 'Copy', translation: 'Copiar' }] }, es_: { terms: [] } } }
	} else {
		output = { entries: each((m, locale, l) => m.key === 'paste' && locale === 'pl'
			? { project: m.project, locale, key: m.key, decision: 'revise', text: 'Wklej', confidence: 'high', reason: 'Imperative' }
			: { project: m.project, locale, key: m.key, decision: 'accept', confidence: (m.project === 'dotcom' || m.key === 'copy') && locale === 'pl' ? 'low' : 'high' }) }
	}
	process.stdout.write(JSON.stringify({ is_error: false, total_cost_usd: 0.01, structured_output: output }))
})
`

function fixture(t) {
	const root = mkdtempSync(join(tmpdir(), 'translate-run-test-'))
	t.after(() => rmSync(root, { recursive: true, force: true }))
	const write = (path, value) => {
		mkdirSync(dirname(join(root, path)), { recursive: true })
		writeFileSync(join(root, path), typeof value === 'string' ? value : JSON.stringify(value))
	}
	write('assets/translations/languages.json', [
		{ locale: 'en' },
		{ locale: 'es' },
		{ locale: 'pl' },
	])
	write('assets/translations/main.json', { copy: 'Copy', cut: 'Cut', paste: 'Paste' })
	write('assets/translations/en.json', {})
	write('assets/translations/es.json', { copy: 'Copiar', cut: 'Cortar' })
	write('assets/translations/pl.json', { copy: 'Kopiuj' })
	write('apps/dotcom/client/public/tla/locales/en.json', { abc: { translation: 'Open' } })
	write('apps/dotcom/client/public/tla/locales/es.json', { abc: { translation: 'Abrir' } })
	write('apps/dotcom/client/public/tla/locales/pl.json', {})
	write('src/actions.ts', "defineMessages({ copy: 'Copy' })")
	write('bin/claude', FAKE_CLAUDE)
	chmodSync(join(root, 'bin/claude'), 0o755)
	const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'ignore' })
	git('init', '-q')
	git('add', '-A')
	git('-c', 'user.name=test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'fixture')
	return root
}

test('run triages, generates blind, reviews and applies, holding back low confidence', async (t) => {
	const root = fixture(t)
	const out = join(root, '..', `${root.split('/').pop()}-out`)
	t.after(() => rmSync(out, { recursive: true, force: true }))
	process.env.CLAUDE_BIN = join(root, 'bin/claude')
	t.after(() => delete process.env.CLAUDE_BIN)

	const summary = await run(root, {
		mode: 'full-review',
		locales: ['es', 'pl'],
		budget: 1,
		out,
		log: () => {},
		validate: () => ({}),
	})

	const read = (path) => JSON.parse(readFileSync(join(root, path), 'utf8'))
	assert.deepEqual(read('assets/translations/es.json'), {
		copy: 'Copiar',
		cut: 'Cut-es',
		paste: 'Paste-es',
	})
	assert.deepEqual(read('assets/translations/pl.json'), {
		// Kept as it was: triage retained it with low confidence, so it's held back.
		copy: 'Kopiuj',
		cut: 'Cut-pl',
		paste: 'Wklej',
	})
	// Missing, so written although the reviewer was unsure; it stays unverified.
	assert.deepEqual(read('apps/dotcom/client/public/tla/locales/pl.json'), {
		abc: { translation: 'Open-pl' },
	})
	assert.equal(plan(root, ['pl']).entries.find((e) => e.key === 'abc').reason, 'unverified')
	assert.deepEqual(read('internal/i18n/glossary/es.json'), {
		register: '',
		terms: [{ term: 'Copy', translation: 'Copiar' }],
	})
	assert.equal(read('internal/i18n/context/sdk.json').copy.role, 'action')
	assert.deepEqual(
		{
			pending: summary.pending,
			applied: summary.applied,
			writtenUnverified: summary.writtenUnverified,
			retained: summary.retained,
			unresolved: summary.unresolved,
			undecided: summary.undecided,
			spent: summary.budget.spent,
		},
		{
			pending: 8,
			applied: 5,
			writtenUnverified: 1,
			retained: 2,
			unresolved: 1,
			undecided: 0,
			spent: 0.04,
		}
	)
	assert.equal(plan(root, ['pl']).entries.find((e) => e.key === 'copy').reason, 'unverified')
	assert.match(readFileSync(join(out, 'summary.md'), 'utf8'), /sdk:pl:copy/)
})

test('run stops starting calls once the budget is spent and leaves the rest pending', async (t) => {
	const root = fixture(t)
	const out = join(root, '..', `${root.split('/').pop()}-out`)
	t.after(() => rmSync(out, { recursive: true, force: true }))
	process.env.CLAUDE_BIN = join(root, 'bin/claude')
	t.after(() => delete process.env.CLAUDE_BIN)

	const summary = await run(root, {
		mode: 'full-review',
		locales: ['es', 'pl'],
		budget: 0.065,
		out,
		log: () => {},
		validate: () => ({}),
	})
	// Context and triage fit in the budget; generation and review don't start.
	assert.equal(summary.applied, 0)
	assert.equal(summary.undecided, 5)
	assert.deepEqual(JSON.parse(readFileSync(join(root, 'assets/translations/es.json'), 'utf8')), {
		copy: 'Copiar',
		cut: 'Cortar',
	})
})

test('run records what it spent even when apply fails', async (t) => {
	const root = fixture(t)
	const out = join(root, '..', `${root.split('/').pop()}-out`)
	t.after(() => rmSync(out, { recursive: true, force: true }))
	process.env.CLAUDE_BIN = join(root, 'bin/claude')
	t.after(() => delete process.env.CLAUDE_BIN)

	await assert.rejects(
		run(root, {
			mode: 'full-review',
			locales: ['es', 'pl'],
			budget: 1,
			out,
			log: () => {},
			validate: () => {
				throw new Error('validator crashed')
			},
		}),
		/validator crashed/
	)
	assert.equal(JSON.parse(readFileSync(join(out, 'summary.json'), 'utf8')).budget.spent, 0.04)
})

test('incremental runs skip unverified entries and take only missing and changed ones', async (t) => {
	const root = fixture(t)
	const out = join(root, '..', `${root.split('/').pop()}-out`)
	t.after(() => rmSync(out, { recursive: true, force: true }))
	process.env.CLAUDE_BIN = join(root, 'bin/claude')
	t.after(() => delete process.env.CLAUDE_BIN)

	const accepted = accept(root, [
		scored('es', 'copy', 9, 'Copy', 'Copiar'),
		scored('es', 'cut', 9, 'Cut', 'Cortar'),
	])
	assert.deepEqual(accepted, { accepted: 2, stale: 0 })
	writeFileSync(
		join(root, 'assets/translations/main.json'),
		JSON.stringify({ copy: 'Copy selection', cut: 'Cut', paste: 'Paste' })
	)
	writeFileSync(
		join(root, 'assets/translations/es.json'),
		JSON.stringify({ copy: 'Copiar', cut: 'Recortar' })
	)
	const summary = await run(root, {
		mode: 'incremental',
		locales: ['es', 'pl'],
		budget: 1,
		out,
		log: () => {},
		validate: () => ({}),
	})
	assert.equal(summary.pending, 6)
	const { entries } = JSON.parse(readFileSync(join(out, 'dispositions.json'), 'utf8'))
	assert.deepEqual(entries.map((e) => `${e.project}:${e.locale}:${e.key}`).sort(), [
		'dotcom:pl:abc',
		'sdk:es:copy',
		'sdk:es:cut',
		'sdk:es:paste',
		'sdk:pl:cut',
		'sdk:pl:paste',
	])
	assert.deepEqual(JSON.parse(readFileSync(join(root, 'assets/translations/es.json'), 'utf8')), {
		copy: 'Copiar',
		cut: 'Recortar',
		paste: 'Paste-es',
	})
})

test('score mode back-translates and scores unverified entries without changing anything', async (t) => {
	const root = fixture(t)
	const out = join(root, '..', `${root.split('/').pop()}-out`)
	t.after(() => rmSync(out, { recursive: true, force: true }))
	process.env.CLAUDE_BIN = join(root, 'bin/claude')
	// CI has an API key, which used to switch on --bare.
	process.env.ANTHROPIC_API_KEY = 'test'
	t.after(() => {
		delete process.env.CLAUDE_BIN
		delete process.env.ANTHROPIC_API_KEY
	})
	mkdirSync(join(root, 'internal/i18n/context'), { recursive: true })
	writeFileSync(
		join(root, 'internal/i18n/context/sdk.json'),
		JSON.stringify({
			copy: { role: 'action', meaning: 'Copies the selection', callSites: ['src/actions.ts'] },
		})
	)

	const summary = await run(root, {
		mode: 'score',
		locales: ['es', 'pl'],
		budget: 1,
		out,
		log: () => {},
	})

	const status = execFileSync(
		'git',
		['status', '--porcelain', '--', 'assets', 'apps', 'internal/i18n/translation-state.json'],
		{
			cwd: root,
			encoding: 'utf8',
		}
	)
	assert.equal(status, '')
	const scores = JSON.parse(readFileSync(join(out, 'scores.json'), 'utf8'))
	assert.deepEqual(scores[0], {
		project: 'sdk',
		locale: 'pl',
		key: 'copy',
		score: 3,
		problem: 'Reads as a noun',
		english: 'Copy',
		translation: 'Kopiuj',
		backTranslation: 'back:Kopiuj',
	})
	assert.deepEqual(
		{
			pending: summary.pending,
			scored: summary.scored,
			unscored: summary.unscored,
			spent: summary.budget.spent,
			byLocale: summary.byLocale,
		},
		{
			// es copy/cut, pl copy and dotcom es abc; missing entries have nothing to score.
			pending: 4,
			scored: 4,
			unscored: 0,
			spent: 0.02,
			byLocale: {
				pl: { scored: 1, median: 3, low: 1, middle: 0, high: 0 },
				es: { scored: 3, median: 9, low: 0, middle: 0, high: 3 },
			},
		}
	)
	assert.match(readFileSync(join(out, 'summary.md'), 'utf8'), /sdk:pl:copy` 3: "Copy" → "Kopiuj"/)
})

test('parallel calls never reserve more than the budget, and wait for one to finish', async () => {
	const budget = new Budget(1)
	// Each spends everything it was allowed, the worst case for --max-budget-usd.
	const call = async () => {
		const amount = await budget.reserve(5)
		if (!amount) return 0
		await new Promise((r) => setTimeout(r, 5))
		budget.settle(amount, 'score', amount)
		return amount
	}
	await Promise.all([call(), call(), call(), call()])
	assert.equal(budget.spent, 1)
	assert.equal(budget.reserved, 0)

	const cheap = new Budget(1)
	const first = await cheap.reserve(5)
	const second = cheap.reserve(5)
	// The first call actually spent little, so the second gets what's left.
	cheap.settle(first, 'score', 0.25)
	assert.equal(await second, 0.75)
})

const scored = (locale, key, score, english, translation, extra = {}) => ({
	project: 'sdk',
	locale,
	key,
	score,
	english,
	translation,
	backTranslation: english,
	...extra,
})

test('accepting scores records unchanged high scorers and skips stale and lower ones', (t) => {
	const root = fixture(t)
	const result = accept(root, [
		scored('es', 'copy', 9, 'Copy', 'Copiar'),
		// Edited after it was scored, so the score no longer applies.
		scored('es', 'cut', 9, 'Cut', 'Recortar'),
		scored('pl', 'copy', 5, 'Copy', 'Kopiuj'),
	])
	assert.deepEqual(result, { accepted: 1, stale: 1 })
	const reasons = Object.fromEntries(
		plan(root, ['es', 'pl'], { includeCurrent: true }).entries.map((e) => [
			`${e.locale}:${e.key}`,
			e.reason,
		])
	)
	assert.deepEqual(
		{ esCopy: reasons['es:copy'], esCut: reasons['es:cut'], plCopy: reasons['pl:copy'] },
		{ esCopy: 'current', esCut: 'unverified', plCopy: 'unverified' }
	)
})

test('regenerating scores replaces low scorers without triage, even at low confidence', async (t) => {
	const root = fixture(t)
	const out = join(root, '..', `${root.split('/').pop()}-out`)
	t.after(() => rmSync(out, { recursive: true, force: true }))
	process.env.CLAUDE_BIN = join(root, 'bin/claude')
	t.after(() => delete process.env.CLAUDE_BIN)

	const summary = await regenerate(
		root,
		[
			scored('es', 'cut', 2, 'Cut', 'Cortar', { problem: 'Reads as cutting material' }),
			scored('pl', 'copy', 3, 'Copy', 'Kopiuj', { problem: 'Reads as a noun' }),
			scored('es', 'copy', 9, 'Copy', 'Copiar'),
		],
		{ budget: 1, out, log: () => {}, validate: () => ({}) }
	)

	const read = (path) => JSON.parse(readFileSync(join(root, path), 'utf8'))
	assert.deepEqual(read('assets/translations/es.json'), { copy: 'Copiar', cut: 'Cut-es' })
	// The reviewer was unsure of the new text, but the old was judged wrong, so it's written.
	assert.deepEqual(read('assets/translations/pl.json'), { copy: 'Copy-pl' })
	const reasons = Object.fromEntries(
		plan(root, ['es', 'pl'], { includeCurrent: true }).entries.map((e) => [
			`${e.locale}:${e.key}`,
			e.reason,
		])
	)
	assert.deepEqual(
		{ esCut: reasons['es:cut'], plCopy: reasons['pl:copy'], esCopy: reasons['es:copy'] },
		{ esCut: 'current', plCopy: 'unverified', esCopy: 'unverified' }
	)
	assert.deepEqual(
		{
			pending: summary.pending,
			applied: summary.applied,
			writtenUnverified: summary.writtenUnverified,
			stale: summary.stale,
		},
		{ pending: 2, applied: 2, writtenUnverified: 1, stale: 0 }
	)
	assert.equal(summary.budget.byPhase.triage, undefined)
})
