import { type ButtonHTMLAttributes, useEffect, useMemo, useState } from 'react'
import {
	defineMessages,
	useTranslation,
	useValue,
	type TLLibrary,
	type TLLibraryId,
	type TLLibraryItemId,
} from 'tldraw'
import type { LibrarySource } from '../lib/LibrarySource'
import { LibraryItems } from './library-items'
import { getLibrariesToSearch, searchLibraries } from './panel-search'
import type { PrepareItemContent } from './save-shapes'
import { useItemOrdering } from './use-item-ordering'

const messages = defineMessages({
	noResults: { id: 'libraries.search.no-results', defaultMessage: 'No items found' },
	searching: { id: 'libraries.search.searching', defaultMessage: 'Searching…' },
})

export interface SearchResultsProps {
	source: LibrarySource
	libraries: TLLibrary[]
	query: string
	getItemProps(itemId: TLLibraryItemId): ButtonHTMLAttributes<HTMLButtonElement>
	placeItem(itemId: TLLibraryItemId): void
	prepareItemContent?: PrepareItemContent
	/** The library a drag of shapes on the canvas is over, outlined as its drop target. */
	dropTarget?: TLLibraryId
}

/**
 * The panel's matches for a search, under the name of the library each is from, folded or not.
 * Asks the source to load the items of each library the search looks in (see
 * {@link getLibrariesToSearch}), so that a source that fetches them separately is searched in full.
 */
export function SearchResults({
	source,
	libraries,
	query,
	dropTarget,
	...itemProps
}: SearchResultsProps) {
	const msg = useTranslation()
	const searched = useValue(
		'libraries to search',
		() => getLibrariesToSearch(source, libraries, query),
		[source, libraries, query]
	)
	const results = useValue(
		'library search results',
		() => searchLibraries(searched, (library) => source.getItems(library.id), query),
		[source, searched, query]
	)
	const loading = useValue(
		'library search loading',
		() => {
			const isLoadingItems = source.isLoadingItems
			return !!isLoadingItems && searched.some((l) => isLoadingItems.call(source, l.id))
		},
		[source, searched]
	)

	useEffect(() => {
		const { loadItems } = source
		if (!loadItems) return
		for (const library of searched) loadItems.call(source, library.id)
	}, [source, searched])

	if (results.length === 0) {
		return (
			<p className="tlui-libraries-panel__empty">
				{msg(loading ? messages.searching : messages.noResults)}
			</p>
		)
	}

	return results.map(({ library, items }) => (
		<SearchResultGroup
			key={library.id}
			source={source}
			library={library}
			itemIds={items && items.map((item) => item.id)}
			isDropTarget={library.id === dropTarget}
			{...itemProps}
		/>
	))
}

function SearchResultGroup({
	source,
	library,
	itemIds,
	getItemProps,
	placeItem,
	prepareItemContent,
	isDropTarget,
}: Omit<SearchResultsProps, 'libraries' | 'query' | 'dropTarget'> & {
	library: TLLibrary
	isDropTarget: boolean
	/** Left out when the library matched by name, so all its items show. */
	itemIds?: TLLibraryItemId[]
}) {
	const [element, setElement] = useState<HTMLElement | null>(null)
	const { ordering, reversed } = useItemOrdering(source)
	const key = itemIds && itemIds.join()
	const itemFilter = useMemo(() => {
		if (key === undefined) return undefined
		const ids = new Set(key.split(','))
		return (item: { id: string }) => ids.has(item.id)
	}, [key])

	return (
		<section
			ref={setElement}
			className="tlui-libraries-section"
			aria-label={library.name}
			data-library-id={library.id}
			data-drop-target={isDropTarget || undefined}
		>
			<header className="tlui-libraries-panel__header">
				<h3 className="tlui-libraries-panel__title tlui-libraries-panel__result-title">
					<span className="tlui-libraries-panel__name">{library.name}</span>
				</h3>
			</header>
			<LibraryItems
				source={source}
				library={library}
				container={element}
				getItemProps={getItemProps}
				placeItem={placeItem}
				ordering={ordering}
				reversed={reversed}
				itemFilter={itemFilter}
				prepareItemContent={prepareItemContent}
			/>
		</section>
	)
}
