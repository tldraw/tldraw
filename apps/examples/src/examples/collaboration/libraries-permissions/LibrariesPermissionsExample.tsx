import {
	AddToLibraryMenuItem,
	BoardLibrarySource,
	getLibraryRejection,
	LibrariesPanel,
	librariesPanelOpen,
	libraryPermissions,
	LibrariesQuickActions,
	type TLLibraryCheck,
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

// [1]
function mayChangeLibraries(check: TLLibraryCheck) {
	if (check.permission === 'delete-libraries') return false
	if (check.permission === 'delete-library-items') {
		return !check.data || check.data.items.every((item) => item.name === undefined)
	}
	return true
}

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
		() =>
			createTLStore({
				schema: createTLSchema({ records: librarySchemaRecords }),
				// [3]
				onBeforeCommit: (commit) => getLibraryRejection(commit, mayChangeLibraries),
			}),
		[]
	)

	return (
		<div className="tldraw__editor">
			<Tldraw
				store={store}
				components={components}
				onMount={(editor) => {
					librariesPanelOpen.set(editor, true)
					// [2]
					for (const permission of libraryPermissions) {
						editor.registerPermissionHandler(permission, (data) =>
							mayChangeLibraries({ permission, data } as TLLibraryCheck)
						)
					}
				}}
			/>
		</div>
	)
}

/*
[1]
One rule for both sides. It gets a permission and the records the change would touch, so it can
depend on them. Without data, it is asked whether the user can make the change at all.

[2]
The libraries UI asks the editor's permission handlers before it offers a change. Handlers are
advice for the UI: they don't stop a write.

[3]
`onBeforeCommit` does stop a write. `getLibraryRejection` works out which library permissions a
change needs and asks the same rule. Pass the same check to your sync room, where it runs on the
server for every client.
*/
