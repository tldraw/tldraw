import { useLayoutEffect } from 'react'
import { type Editor, type TLPermissions, useEditor, useValue } from 'tldraw'
import {
	libraryPermissions,
	type LibrarySource,
	type TLLibraryPermission,
	type TLLibraryPermissions,
} from '../lib/LibrarySource'

const registrations = new WeakMap<Editor, Map<LibrarySource, { count: number; remove(): void }>>()

/**
 * Registers a source's {@link LibrarySource.can} as the editor's permission handlers for the
 * library permissions, so that `editor.can` answers for the source as well as for the host's own
 * handlers. Registering a source again counts it rather than asking it twice.
 *
 * An editor answers for one source at a time: a second source would refuse the first's libraries.
 * Give several to a `CompositeLibrarySource` and register that.
 *
 * @returns A function that removes this registration.
 * @public
 */
export function registerLibrarySource(editor: Editor, source: LibrarySource): () => void {
	let sources = registrations.get(editor)
	if (!sources) registrations.set(editor, (sources = new Map()))
	let registration = sources.get(source)
	if (!registration) {
		const removers = libraryPermissions.map((permission) =>
			editor.registerPermissionHandler(permission, (data) =>
				// The same type: `TLPermissions` extends `TLLibraryPermissions`, which a union key hides.
				source.can(permission, data as TLLibraryPermissions[typeof permission])
			)
		)
		registration = { count: 0, remove: () => removers.forEach((remove) => remove()) }
		sources.set(source, registration)
	}
	const registered = registration
	registered.count++
	let removed = false
	return () => {
		if (removed) return
		removed = true
		if (--registered.count > 0) return
		registered.remove()
		sources.delete(source)
	}
}

/**
 * Keeps a source registered with the editor (see {@link registerLibrarySource}) while the
 * component is mounted. Every libraries component and hook that asks `editor.can` calls it.
 * @public
 */
export function useLibrarySource(source: LibrarySource) {
	const editor = useEditor()
	// Before paint, otherwise the first frame offers what the source refuses.
	useLayoutEffect(() => registerLibrarySource(editor, source), [editor, source])
	return editor
}

/**
 * Whether the current user may make a change: the host's permission handlers and the source must
 * both allow it. Updates when the answer changes.
 * @public
 */
export function useLibraryCan<P extends TLLibraryPermission>(
	source: LibrarySource,
	permission: P,
	data?: TLLibraryPermissions[P]
): boolean {
	const editor = useLibrarySource(source)
	// The data is usually built during render, so it is compared by value.
	const dataKey = data === undefined ? undefined : JSON.stringify(data)
	return useValue('library can', () => editor.can(permission, data as TLPermissions[P]), [
		editor,
		permission,
		dataKey,
	])
}
