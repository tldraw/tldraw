import { useValue } from 'tldraw'
import type { LibrarySource, TLLibraryPermission, TLLibraryPermissions } from '../lib/LibrarySource'

/**
 * Whether the current user may make a change, as {@link LibrarySource.can} answers. Updates when
 * the source's answer changes.
 * @public
 */
export function useLibraryCan<P extends TLLibraryPermission>(
	source: LibrarySource,
	permission: P,
	data?: TLLibraryPermissions[P]
): boolean {
	// The data is usually built during render, so it is compared by value.
	const dataKey = data === undefined ? undefined : JSON.stringify(data)
	return useValue('library can', () => source.can(permission, data), [source, permission, dataKey])
}
