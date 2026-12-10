import { type Editor, type TLPermissions, useEditor, useValue } from 'tldraw'
import type { LibrarySource, TLLibraryPermission, TLLibraryPermissions } from '../lib/LibrarySource'

/**
 * Whether the current user may make a change: the editor's permission handlers and the source
 * must both allow it. Reactive.
 * @public
 */
export function libraryCan<P extends TLLibraryPermission>(
	editor: Editor,
	source: LibrarySource,
	permission: P,
	data?: TLLibraryPermissions[P]
): boolean {
	// The same type: `TLPermissions` extends `TLLibraryPermissions`, which a generic key hides.
	return editor.can(permission, data as TLPermissions[P]) && source.can(permission, data)
}

/**
 * Whether the current user may make a change, as {@link libraryCan} answers. Updates when the
 * answer changes.
 * @public
 */
export function useLibraryCan<P extends TLLibraryPermission>(
	source: LibrarySource,
	permission: P,
	data?: TLLibraryPermissions[P]
): boolean {
	const editor = useEditor()
	// The data is usually built during render, so it is compared by value.
	const dataKey = data === undefined ? undefined : JSON.stringify(data)
	return useValue('library can', () => libraryCan(editor, source, permission, data), [
		editor,
		source,
		permission,
		dataKey,
	])
}
