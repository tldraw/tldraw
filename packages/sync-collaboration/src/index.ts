import { registerTldrawLibraryVersion } from '@tldraw/utils'

// Server-side logic for tldraw's collaboration features, safe to import from any sync
// server — no react or client-editor dependencies.
export {
	type CommentCheckOptions,
	type CommentModification,
	type CommentModificationContext,
	createCommentCheck,
} from './comment-check'

registerTldrawLibraryVersion(
	(globalThis as any).TLDRAW_LIBRARY_NAME,
	(globalThis as any).TLDRAW_LIBRARY_VERSION,
	(globalThis as any).TLDRAW_LIBRARY_MODULES
)
