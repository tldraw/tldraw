import path from 'node:path'
import * as ts from 'typescript/unstable/ast'
import { API, type Checker, type Symbol as TsSymbol, SymbolFlags } from 'typescript/unstable/async'
import { createVirtualFileSystem } from 'typescript/unstable/fs'

export const editorPath = 'packages/editor/src/lib/editor/Editor.ts'
export type Fn =
	| ts.MethodDeclaration
	| ts.FunctionDeclaration
	| ts.ArrowFunction
	| ts.FunctionExpression
interface Definition {
	name: string
	file: string
	fn: Fn
}

interface Target extends Definition {
	id: string
	kind: 'method' | 'helper'
	dependencies: Set<string>
}

const files = new WeakMap<ts.SourceFile, string>()
export function fileOf(node: ts.Node) {
	const source = node.getSourceFile()
	let file = files.get(source)
	if (!file) {
		file = path.relative(process.cwd(), source.fileName).split(path.sep).join('/')
		files.set(source, file)
	}
	return file
}

export function line(node: ts.Node) {
	return node.getSourceFile().getLineAndCharacterOfPosition(node.getStart()).line + 1
}

export function isComputed(method: ts.MethodDeclaration) {
	return !!method.modifiers?.some(
		(m) => ts.isDecorator(m) && /^computed(?:$|[<(])/.test(m.expression.getText())
	)
}

async function implementation(symbol: TsSymbol, checker: Checker): Promise<Definition | undefined> {
	if (symbol.flags & SymbolFlags.Alias) symbol = await checker.getAliasedSymbol(symbol)
	for (const handle of symbol.declarations) {
		if (
			![
				ts.SyntaxKind.FunctionDeclaration,
				ts.SyntaxKind.VariableDeclaration,
				ts.SyntaxKind.MethodDeclaration,
			].includes(handle.kind)
		)
			continue
		const node = await handle.resolve()
		if (!node) continue
		const file = fileOf(node)
		if (ts.isFunctionDeclaration(node) && node.body && ts.isSourceFile(node.parent)) {
			return { name: node.name?.text ?? 'default', file, fn: node }
		}
		if (ts.isVariableDeclaration(node) && ts.isSourceFile(node.parent.parent.parent)) {
			const fn = node.initializer
			if (fn && (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)))
				return { name: node.name.getText(), file, fn }
		}
		if (ts.isMethodDeclaration(node) && node.body && ts.isClassDeclaration(node.parent)) {
			const owner = node.parent
			const isStatic = !!(node.modifierFlags & ts.ModifierFlags.Static)
			if (!isStatic && owner.modifierFlags & ts.ModifierFlags.Abstract) continue
			const name = owner.name?.text + (isStatic ? '.' : '.prototype.') + node.name.getText()
			return { name, file, fn: node }
		}
	}
	return undefined
}

// Resolve references in batches while the compiler snapshot is open. Using the
// symbol at each use handles aliases, barrels, overloads and same-named helpers.
async function resolveHelpers(methods: Map<string, ts.MethodDeclaration>, checker: Checker) {
	const references = new Map<ts.Node, Fn>()
	const seen = new Map<number, Definition | undefined>()
	const targets = new Map<Fn, Target>()
	let pending: Target[] = []
	function register(definition: Definition, kind: Target['kind']) {
		const { fn, file, name } = definition
		const id = kind === 'method' ? name : file + '#' + name
		const target: Target = { ...definition, id, kind, dependencies: new Set() }
		targets.set(fn, target)
		pending.push(target)
		return target
	}
	for (const [name, fn] of methods) register({ name, fn, file: editorPath }, 'method')
	while (pending.length) {
		const uses: { id: ts.Identifier; owner: Target }[] = []
		for (const owner of pending) {
			function collect(node: ts.Node) {
				if (ts.isTypeNode(node)) return
				if (ts.isIdentifier(node)) uses.push({ id: node, owner })
				else node.forEachChild(collect)
			}
			if (owner.fn.body) collect(owner.fn.body)
		}
		pending = []
		const symbols = await checker.getSymbolAtLocation(uses.map((use) => use.id))
		for (const [i, symbol] of symbols.entries()) {
			if (
				!symbol ||
				!(
					symbol.flags &
					(SymbolFlags.Alias | SymbolFlags.Function | SymbolFlags.Variable | SymbolFlags.Method)
				)
			)
				continue
			if (!seen.has(symbol.id)) seen.set(symbol.id, await implementation(symbol, checker))
			const helper = seen.get(symbol.id)
			if (!helper) continue
			const { owner, id } = uses[i]
			const target = targets.get(helper.fn) ?? register(helper, 'helper')
			owner.dependencies.add(target.id)
			references.set(id, target.fn)
		}
	}
	return { references, targets }
}

export async function parseEditor(files: Record<string, string>) {
	if (!(editorPath in files)) throw new Error('Missing ' + editorPath)
	const config = path.resolve('tsconfig.json')
	const file = path.resolve(editorPath)
	const fs = createVirtualFileSystem({
		...Object.fromEntries(Object.entries(files).map(([name, text]) => [path.resolve(name), text])),
		[config]: JSON.stringify({
			compilerOptions: {
				noLib: true,
				types: [],
				module: 'esnext',
				moduleResolution: 'bundler',
				jsx: 'preserve',
				paths: { '@tldraw/*': ['./packages/*/src/index.ts'] },
			},
			files: [editorPath],
		}),
	})
	// A missing import in an older revision must never fall back to the checkout.
	const api = new API({ fs: { ...fs, readFile: (name) => fs.readFile!(name) ?? null } })
	try {
		const snapshot = await api.updateSnapshot({ openProjects: [config] })
		const { program, checker } = snapshot.getProjects()[0]
		const errors = await program.getSyntacticDiagnostics()
		if (errors.length) throw new Error(errors.map((e) => e.fileName + ' ' + e.text).join('\n'))
		const tree = await program.getSourceFile(file)
		const editor = tree?.statements.find(
			(s): s is ts.ClassDeclaration => ts.isClassDeclaration(s) && s.name?.text === 'Editor'
		)
		if (!tree || !editor) throw new Error('Expected a class named Editor')
		const methods = new Map<string, ts.MethodDeclaration>()
		for (const member of editor.members) {
			if (ts.isMethodDeclaration(member) && member.body) methods.set(member.name.getText(), member)
		}
		return { methods, ...(await resolveHelpers(methods, checker)) }
	} finally {
		await api.close()
	}
}

export type EditorSource = Awaited<ReturnType<typeof parseEditor>>
