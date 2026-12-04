export const MAX_NUMBER_OF_FILES = 200
export const MAX_NUMBER_OF_WORKSPACES = 20
export const MAX_WORKSPACE_NAME_LENGTH = 100
export const MAX_LIBRARY_NAME_LENGTH = 100
export const MAX_NUMBER_OF_LIBRARIES = 1000
export const MAX_NUMBER_OF_LIBRARY_ITEMS = 5000
/** How long a library's or library item's `meta` may be, as JSON. */
export const MAX_LIBRARY_META_LENGTH = 4096
/** How many library items one request to the sync worker may add. */
export const MAX_LIBRARY_ITEMS_PER_REQUEST = 50

/**
 * How many of each library's first items the libraries queries sync, to preview it in a list of
 * libraries without syncing all its items.
 */
export const LIBRARY_PREVIEW_ITEM_COUNT = 10
/**
 * How many bytes of content and thumbnails one request to the sync worker may add, across its
 * items. Enough for one item of the largest content and thumbnails the worker accepts.
 */
export const MAX_LIBRARY_ITEMS_REQUEST_BYTES = 10_000_000
/**
 * How many uploaded files, such as images, the items of one request to the sync worker may refer
 * to between them. The worker copies each one for its item, and a request can only make so many
 * R2 calls.
 */
export const MAX_LIBRARY_ITEM_UPLOADS_PER_REQUEST = 200

export const ROOM_SIZE_LIMIT_MB = 25

/**
 * `createSource` value for a new workspace's first file. The sync worker resolves it to the
 * current welcome template's published snapshot (or a committed default if none is set),
 * forking that content into the new file. Unlike the other `createSource` prefixes this is a
 * fixed marker with no id — the worker decides which file is the welcome template — so the
 * client never needs to know the template's slug and an admin can retarget it without a
 * client change.
 */
export const WELCOME_CREATE_SOURCE = 'welcome'
