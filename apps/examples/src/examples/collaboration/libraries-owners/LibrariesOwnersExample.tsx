import {
	AddToLibraryMenuItem,
	CompositeLibrarySource,
	InMemoryLibrarySource,
	LibrariesPanel,
	librariesPanelOpen,
	LibrariesQuickActions,
	type TLLibraryId,
} from '@tldraw/libraries'
import { DefaultContextMenu, DefaultContextMenuContent, TLComponents, Tldraw } from 'tldraw'
import '@tldraw/libraries/libraries.css'
import 'tldraw/tldraw.css'
import { PACKS, packSource } from '../../../libraries-fixtures/packs'

// [1]
const source = new CompositeLibrarySource({
	id: 'libraries-owners',
	defaultOwnerId: 'personal',
	parts: [
		{
			owner: { id: 'board', name: 'This file' },
			source: new InMemoryLibrarySource({ id: 'libraries-owners-board' }),
		},
		{
			owner: { id: 'personal', name: 'Private to you' },
			source: new InMemoryLibrarySource({ id: 'libraries-owners-personal' }),
		},
		{
			owner: { id: 'shared', name: 'Shared' },
			source: packSource('libraries-owners-shared', [PACKS.wireframing]),
		},
		{
			owner: { id: 'design-team', name: 'Design team' },
			source: packSource('libraries-owners-design-team', [PACKS.diagramming]),
		},
		{
			owner: { id: 'packs', name: 'Packs' },
			source: packSource('libraries-owners-packs', [PACKS.tldrawCharacters]),
		},
	],
})

const components: TLComponents = {
	InFrontOfTheCanvas: () => <LibrariesPanel source={source} />,
	QuickActions: LibrariesQuickActions,
	ContextMenu: (props) => (
		<DefaultContextMenu {...props}>
			<AddToLibraryMenuItem source={source} />
			<DefaultContextMenuContent />
		</DefaultContextMenu>
	),
}

export default function LibrariesOwnersExample() {
	return (
		<div className="tldraw__editor">
			<Tldraw
				components={components}
				onMount={(editor) => {
					librariesPanelOpen.set(editor, true)
					// [2]
					const isPack = (libraryId: TLLibraryId) =>
						source.getLibraries().find((library) => library.id === libraryId)?.ownerId === 'packs'
					editor.registerPermissionHandler(
						'create-libraries',
						(data) => !data || data.libraries.every((library) => library.ownerId !== 'packs')
					)
					for (const permission of ['update-libraries', 'delete-libraries'] as const) {
						editor.registerPermissionHandler(
							permission,
							(data) => !data || data.libraries.every((library) => !isPack(library.id))
						)
					}
					for (const permission of [
						'create-library-items',
						'update-library-items',
						'delete-library-items',
					] as const) {
						editor.registerPermissionHandler(
							permission,
							(data) => !data || data.items.every((item) => !isPack(item.libraryId))
						)
					}
				}}
			/>
		</div>
	)
}

/*
[1]
`CompositeLibrarySource` joins several sources into one, each under an owner. The panel lists every
owner's libraries together, and "Create library" in its menu asks which owner the new library is
for. A library created without choosing an owner, such as "New library" under "Add to library",
goes to `defaultOwnerId`. In a real app each part would be backed by a different store: the board,
the user's account, a team.

[2]
Permission handlers decide what the user may do. Refusing every change to the packs makes them
read-only: their items can be placed, but nothing in them can be changed.
*/
