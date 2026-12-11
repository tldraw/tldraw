import { type TLPermissions, useEditor, useValue } from 'tldraw'
import type { TLLibraryPermission, TLLibraryPermissions } from '../lib/LibrarySource'

/**
 * Whether the current user may make a change to libraries, as `editor.can` answers from the
 * host's permission handlers. Updates when the answer changes.
 * @public
 */
export function useLibraryCan<P extends TLLibraryPermission>(
	permission: P,
	data?: TLLibraryPermissions[P]
): boolean {
	const editor = useEditor()
	// The data is usually built during render, so it is compared by value.
	const dataKey = data === undefined ? undefined : JSON.stringify(data)
	// The same type: `TLPermissions` extends `TLLibraryPermissions`, which a generic key hides.
	return useValue('library can', () => editor.can(permission, data as TLPermissions[P]), [
		editor,
		permission,
		dataKey,
	])
}
