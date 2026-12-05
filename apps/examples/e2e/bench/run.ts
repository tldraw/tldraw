import { execFileSync } from 'node:child_process'
import { log } from 'node:console'
import { randomBytes } from 'node:crypto'
import {
	appendFileSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { chromium, type Browser, type CDPSession } from '@playwright/test'
import { preview } from 'vite'
import { setup, viewport, steps } from './browser'
import {
	key,
	printReport,
	readReport,
	scenarios,
	summarize,
	type Report,
	type Result,
	type Scenario,
	type Workload,
} from './report'

const root = path.resolve(import.meta.dirname, '../../../..')
const git = (cwd: string, ...args: string[]) =>
	execFileSync('git', args, { cwd, encoding: 'utf8' }).trimEnd()
const { values, positionals } = parseArgs({
	allowPositionals: true,
	options: {
		against: { type: 'string' },
		compare: { type: 'boolean' },
		scenario: { type: 'string' },
		size: { type: 'string' },
		repeat: { type: 'string' },
		quick: { type: 'boolean' },
		trace: { type: 'boolean' },
		help: { type: 'boolean' },
		details: { type: 'boolean' },
	},
})
const file = (p: string) => path.resolve(root, p)
const save = (p: string, data: unknown) => {
	writeFileSync(p + '.tmp', JSON.stringify(data, null, 2))
	renameSync(p + '.tmp', p)
}

async function trace(session: CDPSession, prefix: string, run: () => Promise<unknown>) {
	await session.send('Profiler.enable')
	await session.send('Profiler.start')
	await session.send('Tracing.start', {
		categories:
			'devtools.timeline,blink.user_timing,cc,v8,disabled-by-default-devtools.timeline,disabled-by-default-v8.cpu_profiler',
		transferMode: 'ReturnAsStream',
		streamCompression: 'gzip',
	})
	await run()
	const done = new Promise<string>((resolve, reject) =>
		session.once('Tracing.tracingComplete', (e) =>
			e.stream && !e.dataLossOccurred ? resolve(e.stream) : reject(Error('Incomplete trace'))
		)
	)
	await session.send('Tracing.end')
	save(prefix + '.cpuprofile', (await session.send('Profiler.stop')).profile)
	await session.send('Profiler.disable')
	const handle = await done
	for (;;) {
		const chunk = await session.send('IO.read', { handle })
		appendFileSync(
			prefix + '.json.gz',
			Buffer.from(chunk.data, chunk.base64Encoded ? 'base64' : 'utf8')
		)
		if (chunk.eof) break
	}
	await session.send('IO.close', { handle })
}

interface Target {
	name: string
	url: string
	report: Report
}

async function runCase(
	browser: Browser,
	targets: Target[],
	workload: Workload,
	repeat: number,
	out: string
) {
	const runs = []
	for (const target of targets) {
		const driver = await setup(browser, target.url, workload)
		const result: Result = { ...workload, samples: [], summary: {} }
		target.report.cases.push(result)
		runs.push({ target, driver, result })
	}
	for (let i = 0; i <= repeat; i++) {
		for (const { target, driver, result } of runs) {
			log(key(workload), target.name, i === 0 ? 'warmup' : i + '/' + repeat)
			const timeout = setTimeout(() => void driver.page.close(), 120_000)
			const sample = await driver.run().finally(() => clearTimeout(timeout))
			if (i === 0) continue
			result.samples.push(sample)
			result.summary = summarize(result.samples)
			save(path.join(out, target.name + '.json'), target.report)
		}
		runs.reverse()
	}
	for (const { driver, target } of runs) {
		if (values.trace) {
			const prefix = path.join(out, target.name + '-' + key(workload))
			await trace(driver.session, prefix, driver.run)
		}
		await driver.page.context().close()
	}
}

// A per-user random ID survives checkout changes without publishing a hostname or serial number.
function machineId() {
	const dir = path.join(os.homedir(), '.config', 'tldraw')
	const file = path.join(dir, 'benchmark-machine-id')
	mkdirSync(dir, { recursive: true })
	try {
		writeFileSync(file, randomBytes(8).toString('hex'), { flag: 'wx' })
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
	}
	const id = readFileSync(file, 'utf8').trim()
	if (!/^[a-f0-9]{16}$/.test(id)) throw Error('Invalid benchmark machine ID in ' + file)
	return id
}

async function main() {
	if (values.help) {
		log(
			'pnpm bench [--against REF] [--scenario pan|zoom|drag|drag-many] [--size N] [--repeat N] [--quick] [--trace] [--details]\npnpm bench --compare reference.json candidate.json'
		)
		return
	}
	if (values.compare) {
		if (
			positionals.length !== 2 ||
			Object.keys(values).some((k) => !['compare', 'details'].includes(k))
		)
			throw Error('Pass two report paths to --compare')
		return printReport(
			readReport(file(positionals[1])),
			readReport(file(positionals[0])),
			values.details
		)
	}
	const repeat = Number(values.repeat ?? (values.quick ? 2 : 5))
	const sizes =
		values.size !== undefined ? [Number(values.size)] : values.quick ? [1000] : [100, 1000, 3500]
	const selected = values.scenario !== undefined ? [values.scenario as Scenario] : scenarios
	if (
		positionals.length ||
		!Number.isSafeInteger(repeat) ||
		repeat < 1 ||
		sizes.some((n) => !Number.isInteger(n) || n < 100 || n > 4000) ||
		selected.some((s) => !scenarios.includes(s))
	)
		throw Error('Invalid arguments. See pnpm bench --help (size 100–4000, repeat >= 1).')
	const out = file('.bench/' + new Date().toISOString().replaceAll(':', '-'))
	const tmp = mkdtempSync(path.join(os.tmpdir(), 'tldraw-bench-'))
	const cleanup: Array<() => unknown> = [() => rmSync(tmp, { recursive: true, force: true })]
	const abort = new AbortController()
	for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const)
		process.on(sig, () => abort.abort(Error('Benchmark interrupted')))
	const check = () => abort.signal.throwIfAborted()
	try {
		mkdirSync(out, { recursive: true })
		log('Results', out)
		const builds = [{ name: 'working', cwd: root }]
		if (values.against !== undefined) {
			const revision = git(
				root,
				'rev-parse',
				'--verify',
				'--end-of-options',
				values.against + '^{commit}'
			)
			const cwd = path.join(tmp, 'reference')
			git(root, 'worktree', 'add', '--detach', cwd, revision)
			cleanup.push(() => git(root, 'worktree', 'remove', '--force', cwd))
			execFileSync('pnpm', ['install', '--frozen-lockfile'], {
				cwd,
				stdio: 'inherit',
				env: { ...process.env, HUSKY: '0' },
			})
			builds.unshift({ name: 'reference', cwd })
		}
		const browser = await chromium.launch({
			channel: 'chrome',
			handleSIGINT: false,
			handleSIGTERM: false,
			handleSIGHUP: false,
		})
		cleanup.push(() => browser.close())
		abort.signal.addEventListener('abort', () => void browser.close())
		const probe = await browser.newPage({ viewport, deviceScaleFactor: 1 })
		const renderer = await probe.evaluate(() => {
			const gl = document.createElement('canvas').getContext('webgl')
			const ext = gl?.getExtension('WEBGL_debug_renderer_info')
			return gl && ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : ''
		})
		await probe.close()
		if (!renderer || /swiftshader|llvmpipe|software/i.test(renderer))
			throw Error('Hardware WebGL unavailable: ' + renderer)
		const environment = {
			machineId: machineId(),
			cpu: os.cpus()[0].model,
			cores: os.cpus().length,
			memory: os.totalmem(),
			os: os.platform() + ' ' + os.release() + ' ' + os.arch(),
			chrome: browser.version(),
			renderer,
			viewport: viewport.width + 'x' + viewport.height,
			dpr: 1,
			steps,
			seed: 42,
		}
		log(environment)
		const targets: Target[] = []
		for (const { name, cwd } of builds) {
			check()
			const report: Report = {
				version: 1,
				revision: git(cwd, 'rev-parse', 'HEAD'),
				dirty: git(cwd, 'status', '--porcelain'),
				environment,
				cases: [],
			}
			const dist = path.join(tmp, name + '-dist')
			// A second automatic install can rewrite the reference lockfile after the frozen install.
			execFileSync(
				'pnpm',
				[
					'--config.verifyDepsBeforeRun=false',
					'exec',
					'vite',
					'build',
					'--outDir',
					dist,
					'--logLevel',
					'error',
				],
				{
					cwd: path.join(cwd, 'apps/examples'),
					stdio: 'inherit',
				}
			)
			const server = await preview({
				configFile: false,
				root: dist,
				build: { outDir: dist },
				preview: { host: '127.0.0.1', port: 0 },
			})
			cleanup.push(() => server.close())
			targets.push({ name, report, url: server.resolvedUrls!.local[0].replace(/\/$/, '') })
		}
		for (const size of sizes) {
			for (const scenario of selected) {
				for (const minimap of [false, true]) {
					check()
					await runCase(browser, targets, { size, scenario, minimap }, repeat, out)
				}
			}
		}
		printReport(
			targets.at(-1)!.report,
			targets.length === 2 ? targets[0].report : undefined,
			values.details
		)
		log('Results', out)
	} finally {
		for (const dispose of cleanup.reverse())
			try {
				await dispose()
			} catch (e) {
				console.error(e)
				process.exitCode = 1
			}
	}
}
main().catch((e) => {
	console.error(e)
	process.exitCode = 1
})
