import { type Editor, type TLPermissions, useEditor, useValue } from 'tldraw'
import {
	sourceAllows,
	type LibrarySource,
	type TLLibraryCheck,
	type TLLibraryPermission,
	type TLLibraryPermissions,
} from '../lib/LibrarySource'

/**
 * Whether to offer the current user a change: they may make it, as `editor.can` answers from the
 * host's permission handlers, and the source's state leaves room for it (see
 * {@link sourceAllows}). Reactive.
 * @public
 */
export function libraryCan<P extends TLLibraryPermission>(
	editor: Editor,
	source: LibrarySource,
	permission: P,
	data?: TLLibraryPermissions[P]
): boolean {
	// The same type: `TLPermissions` extends `TLLibraryPermissions`, which a generic key hides.
	return (
		editor.can(permission, data as TLPermissions[P]) &&
		sourceAllows(source, { permission, data } as TLLibraryCheck)
	)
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
