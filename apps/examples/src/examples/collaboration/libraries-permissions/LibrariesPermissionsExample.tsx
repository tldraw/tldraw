import {
	AddToLibraryMenuItem,
	BoardLibrarySource,
	LibrariesPanel,
	librariesPanelOpen,
	LibrariesQuickActions,
} from '@tldraw/libraries'
import { useMemo } from 'react'
import {
	createTLSchema,
	createTLStore,
	DefaultContextMenu,
	DefaultContextMenuContent,
	Editor,
	librarySchemaRecords,
	TLComponents,
	Tldraw,
	useEditor,
	useToasts,
	useTranslation,
} from 'tldraw'
import '@tldraw/libraries/libraries.css'
import 'tldraw/tldraw.css'

const sources = new WeakMap<Editor, BoardLibrarySource>()

function useBoardLibraries() {
	const editor = useEditor()
	const toasts = useToasts()
	const msg = useTranslation()
	let source = sources.get(editor)
	if (!source) {
		source = new BoardLibrarySource(editor, { toasts, msg })
		sources.set(editor, source)
	}
	return source
}

const components: TLComponents = {
	InFrontOfTheCanvas: () => <LibrariesPanel source={useBoardLibraries()} />,
	QuickActions: LibrariesQuickActions,
	ContextMenu: (props) => (
		<DefaultContextMenu {...props}>
			<AddToLibraryMenuItem source={useBoardLibraries()} />
			<DefaultContextMenuContent />
		</DefaultContextMenu>
	),
}

export default function LibrariesPermissionsExample() {
	const store = useMemo(
		() => createTLStore({ schema: createTLSchema({ records: librarySchemaRecords }) }),
		[]
	)

	return (
		<div className="tldraw__editor">
			<Tldraw
				store={store}
				components={components}
				onMount={(editor) => {
					librariesPanelOpen.set(editor, true)
					// [1]
					editor.registerPermissionHandler('delete-libraries', () => false)
					// [2]
					editor.registerPermissionHandler('delete-library-items', (data) => {
						if (!data) return true
						return data.items.every((item) => item.name === undefined)
					})
				}}
			/>
		</div>
	)
}

/*
[1]
A handler that returns `false` refuses the change, and the libraries UI stops offering it. Handlers
are advice for the UI: they don't stop a write. Enforce the same rule where the records are saved,
on your server.

[2]
A handler gets the records the change would touch, so a rule can depend on them. Without data, the
UI is asking whether the user can make the change at all.
*/
