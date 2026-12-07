// This module is part of the headless core. It must not import React or touch the DOM.
import type { CustomRecordInfo } from '@tldraw/tlschema'
import type { TLAnyBindingUtilConstructor } from '../config/defaultBindings'
import type { TLAnyShapeUtilConstructor } from '../config/defaultShapes'
import type { Editor, TLEditorOptions } from '../editor/Editor'
import type { TLStateNodeConstructor } from '../editor/tools/StateNode'

/**
 * A typed key for a service that one plugin provides and other plugins use. Two plugins can
 * provide the same capability with different implementations, for example a DOM text measurer
 * and a headless one. The editor installs exactly one provider per capability.
 *
 * @public
 */
export interface TLCapability<T> {
	readonly id: string
	/** @internal Phantom field that carries the service type. It has no runtime value. */
	readonly __type?: T
}

/**
 * Define a capability.
 *
 * @example
 * ```ts
 * const clockCapability = defineCapability<{ now(): number }>('clock')
 * ```
 *
 * @public
 */
export function defineCapability<T>(id: string): TLCapability<T> {
	return { id }
}

/**
 * A typed extension point. The plugin that owns a behavior defines the slot. Other plugins add
 * contributions to it, and the owner decides how to run them, see {@link TLPluginHost}.
 *
 * @public
 */
export interface TLSlot<T> {
	readonly id: string
	/** @internal Phantom field that carries the contribution type. It has no runtime value. */
	readonly __type?: T
}

/**
 * Define a slot.
 *
 * @example
 * ```ts
 * const canSnapToShapeSlot = defineSlot<TLPipe<boolean, [TLShape]>>('snapping.canSnapToShape')
 * ```
 *
 * @public
 */
export function defineSlot<T>(id: string): TLSlot<T> {
	return { id }
}

/**
 * A slot contribution that transforms a value. Contributions run in order and each one gets the
 * previous result. Run with {@link TLPluginHost.pipe}.
 *
 * @public
 */
export type TLPipe<V, Args extends unknown[] = []> = (value: V, ...args: Args) => V

/**
 * A slot contribution in a chain of responsibility. A contribution either handles the input and
 * returns a result, or passes the input to the next contribution with `next`. Run with
 * {@link TLPluginHost.chain}.
 *
 * @public
 */
export type TLChainHandler<In, Out> = (input: In, next: (input: In) => Out) => Out

/**
 * Where a contribution goes relative to the contributions of other plugins. Without constraints,
 * contributions run in plugin install order.
 *
 * @public
 */
export interface TLContributionOrder {
	/** Run before the contributions of these plugin ids. */
	before?: readonly string[]
	/** Run after the contributions of these plugin ids. */
	after?: readonly string[]
}

/**
 * What a plugin gets during setup.
 *
 * @public
 */
export interface TLPluginContext {
	readonly editor: Editor
	/**
	 * The options that the editor was created with. Plugins read their configuration from here,
	 * for example `themes` or `fontAssetUrls`.
	 */
	readonly editorOptions: Readonly<TLEditorOptions>
	/** Add a contribution to a slot. Returns a function that removes it. */
	contribute<T>(slot: TLSlot<T>, value: T, order?: TLContributionOrder): () => void
	/** Run a function when the editor is disposed. Disposers run in reverse install order. */
	onDispose(dispose: () => void): void
	/**
	 * Aborted when the editor is disposed, after all disposers ran. Pass it to APIs that take an
	 * `AbortSignal`, such as `addEventListener` and `fetch`, and check it after async work.
	 *
	 * @example
	 * ```ts
	 * window.addEventListener('resize', onResize, { signal: ctx.signal })
	 * ```
	 */
	readonly signal: AbortSignal
}

/**
 * Capabilities that a plugin uses, by the names that its `setup` receives them under.
 *
 * @example
 * ```ts
 * requires: { camera: cameraCapability, selection: selectionCapability }
 * ```
 *
 * @public
 */
export interface TLCapabilityMap {
	readonly [name: string]: TLCapability<any>
}

/**
 * The services for a {@link TLCapabilityMap}, by name.
 *
 * @public
 */
export type TLCapabilityServices<M extends TLCapabilityMap> = {
	readonly [K in keyof M]: M[K] extends TLCapability<infer T> ? T : never
}

/**
 * What a plugin's `setup` gets as its second argument: each capability in `requires`, and each
 * capability in `optional` or undefined when no installed plugin provides it.
 *
 * @public
 */
export type TLPluginDependencies<
	R extends TLCapabilityMap,
	O extends TLCapabilityMap,
> = TLCapabilityServices<R> & {
	readonly [K in keyof O]: (O[K] extends TLCapability<infer T> ? T : never) | undefined
}

/**
 * What a plugin's `setup` returns: the implementation of each capability in `provides`, under
 * the same name. A plugin that provides nothing returns nothing.
 *
 * @public
 */
export type TLPluginSetupResult<P extends TLCapabilityMap> = string extends keyof P
	? unknown
	: keyof P extends never
		? void
		: TLCapabilityServices<P>

/**
 * A unit of editor behavior.
 *
 * Records (shape, binding and tool definitions) are static, because the store schema must be
 * known before the store exists. Everything else happens in `setup`.
 *
 * @public
 */
export interface TLPlugin<
	R extends TLCapabilityMap = TLCapabilityMap,
	O extends TLCapabilityMap = TLCapabilityMap,
	P extends TLCapabilityMap = TLCapabilityMap,
> {
	/** A unique id. Contribution ordering and error messages use it. */
	readonly id: string
	/**
	 * Capabilities that this plugin provides, by name. `setup` returns an object with the
	 * implementation of each one under its name. Providers are set up before the plugins that
	 * use them.
	 */
	readonly provides?: P
	/**
	 * Capabilities that must be present, by name. Their providers are set up before this plugin,
	 * and `setup` gets each one under its name.
	 */
	readonly requires?: R
	/**
	 * Capabilities that this plugin uses when present, by name. Their providers are set up
	 * first. `setup` gets each one under its name, or undefined when no plugin provides it.
	 */
	readonly optional?: O
	/** Shape utils that this plugin adds to the editor and to the store schema. */
	readonly shapeUtils?: readonly TLAnyShapeUtilConstructor[]
	/** Binding utils that this plugin adds to the editor and to the store schema. */
	readonly bindingUtils?: readonly TLAnyBindingUtilConstructor[]
	/** Tools that this plugin adds to the editor's root state. */
	readonly tools?: readonly TLStateNodeConstructor[]
	/**
	 * Record types that this plugin adds to the store schema, by type name, for data that is not a
	 * shape, binding or asset. A store that the app creates must include them: build its schema
	 * with {@link createTLSchemaFromPlugins}, on the client and on the sync server. If the store's
	 * schema lacks one, the editor throws when it starts.
	 */
	readonly records?: Readonly<Record<string, CustomRecordInfo>>
	setup?(ctx: TLPluginContext, deps: TLPluginDependencies<R, O>): TLPluginSetupResult<P>
}

/**
 * Define a plugin. This is an identity function that gives type inference: `setup` gets the
 * services of `requires` and `optional` with their types, and must return the services of
 * `provides`.
 *
 * @example
 * ```ts
 * const clockCapability = defineCapability<{ now(): number }>('clock')
 *
 * const clockPlugin = definePlugin({
 * 	id: 'clock',
 * 	provides: { clock: clockCapability },
 * 	requires: { camera: cameraCapability },
 * 	setup(ctx, { camera }) {
 * 		return { clock: { now: () => Date.now() } }
 * 	},
 * })
 * ```
 *
 * @public
 */
export function definePlugin<
	// eslint-disable-next-line @typescript-eslint/no-empty-object-type
	R extends TLCapabilityMap = {},
	// eslint-disable-next-line @typescript-eslint/no-empty-object-type
	O extends TLCapabilityMap = {},
	// eslint-disable-next-line @typescript-eslint/no-empty-object-type
	P extends TLCapabilityMap = {},
>(plugin: TLPlugin<R, O, P>): TLPlugin<R, O, P> {
	return plugin
}
