import { ReactNode } from 'react'

/** @public */
export interface ItemGridProps {
	/** The grid's tiles, each in an {@link ItemGridTile}. */
	children: ReactNode
}

/**
 * A grid of tiles. Put each tile in an {@link ItemGridTile}.
 * @public @react
 */
export function ItemGrid({ children }: ItemGridProps) {
	return <ul className="tlui-libraries-grid">{children}</ul>
}

/** @public */
export interface ItemGridTileProps {
	children: ReactNode
}

/** One tile in an {@link ItemGrid}. @public @react */
export function ItemGridTile({ children }: ItemGridTileProps) {
	return <li>{children}</li>
}
