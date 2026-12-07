# Editor plugins

The editor is the `Editor` class plus plugins. The `Editor` class holds the store and history, shape, binding and asset records and their operations, pages, selection and the other page state, styles, the state chart, and the plugin host. Plugins add everything else, including the camera and event dispatch. See [What is a plugin](#what-is-a-plugin) for the full list.

```ts
const editor = createEditor({
	plugins: [...createCorePlugins(), approximateTextMeasurementPlugin(), myShapesPlugin],
})
```

`createEditor` installs only the plugins that it gets. It needs no DOM.

## Packages

- **`@tldraw/core`** has the `Editor` class, the plugin host and the plugins that need no React: the **core plugins** from `createCorePlugins()`, which need no DOM, and the browser plugins such as `domTextMeasurementPlugin` and `domFocusPlugin`. It does not depend on React. Its declarations name React types, such as the `ReactNode` that `ShapeUtil.component` returns, so `react` and `@tiptap/react` are optional peer dependencies. `noReact.test.ts` loads the whole entry with React mocked to throw.
- **`@tldraw/editor`** re-exports `@tldraw/core` and adds the React layer: `TldrawEditor`, the canvas components, the hooks, SVG export and `createDefaultPlugins()`.

## The model

A plugin (`definePlugin`) can:

- declare **records** statically: `shapeUtils`, `bindingUtils`, `tools`, and `records` for other record types, such as comments. The store schema needs them before the store exists. `createEditor` and `<TldrawEditor>` build their own store from them. An app that creates its store, such as a synced one, builds the schema with `createTLSchemaFromPlugins(plugins)`, on the client and on the sync server. If a store lacks a record type that a plugin declares, the editor throws when it starts.
- **provide a capability** (`defineCapability<T>`): a typed service, for example `textMeasurementCapability`. A plugin names what it provides, `provides: { camera: cameraCapability }`, and `setup` returns the implementations under the same names, `return { camera }`. Exactly one plugin provides each capability. Several plugins can implement the same capability, for example DOM and approximate text measurement.
- **require** or **optionally use** capabilities, by name: `requires: { camera: cameraCapability }`. `setup` gets them as its second argument, `setup(ctx, { camera })`, typed from the declaration. An optional capability is `undefined` when no plugin provides it. The host sets up providers first. A missing provider, a duplicate id, two providers of one capability, and a dependency cycle all throw when the editor is created.
- **contribute to a slot** (`defineSlot<T>`): an extension point. The plugin that owns a behavior owns its slot. Other plugins contribute to it, with `before` and `after` constraints on other plugin ids. The owner runs the contributions as a `pipe` (transform a value) or a `chain` (first handler that does not call `next` wins). Slots are reactive, so a computed that reads one updates when contributions change.
- run cleanup with `ctx.onDispose`. Disposers run in reverse setup order. A disposer that throws does not stop the others. `ctx.signal` aborts after the disposers ran; pass it to `addEventListener`, `fetch` and async work.

Public APIs stay on the editor or as free functions over it. The host does not merge plugin APIs into the editor type.

## Compatibility: the old interface is a layer over plugins

`plugins` is the complete list of plugins that an editor installs. When you leave it out, `new Editor()` and `TldrawEditor` install `createDefaultPlugins()`. That is `createCorePlugins()` plus the browser and React plugins. To add plugins, spread the defaults: `plugins: [...createDefaultPlugins(), myPlugin]`. To replace one, filter it out by id and add yours. Two plugins that provide the same capability throw, so a duplicate is never silent. A list without the defaults, such as `[myPlugin]`, gives an editor without a frame loop, DOM focus or React group rendering.

The old members are facades over the plugins. They stay plain fields. When no plugin provides the capability, the field holds a stub that throws a "no installed plugin provides" error when it is used.

| Old API                                                                                                             | Now                                                                                                                    |
| ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `editor.snaps`                                                                                                      | `snappingCapability`, from `snappingPlugin`                                                                            |
| the camera and viewport (`getCamera`, `setCamera`, `zoomIn`, `screenToPage`, `startFollowingUser` and the others)   | `cameraCapability`, from `cameraPlugin`                                                                                |
| `dispatch` and the event pipeline (panning, pinch, wheel, modifier keys, long press)                                | `eventDispatchCapability`, from `eventDispatchPlugin`                                                                  |
| `flipShapes`, `stackShapes`, `packShapes`, `alignShapes`, `distributeShapes`, `stretchShapes`, `resizeToBounds`     | `shapeArrangementCapability`, from `shapeArrangementPlugin`                                                            |
| `resizeShape`, `rotateShapesBy`, `nudgeShapes`                                                                      | `shapeTransformsCapability`, from `shapeTransformsPlugin`                                                              |
| `createPage`, `updatePage`, `renamePage`, `deletePage`                                                              | `pagesCapability`, from `pagesPlugin`                                                                                  |
| `groupShapes`, `ungroupShapes`                                                                                      | `groupingCapability`, from `groupingPlugin`                                                                            |
| `duplicateShapes`, `duplicatePage`                                                                                  | `duplicationCapability`, from `duplicationPlugin`                                                                      |
| `createDeepLink`, `navigateToDeepLink`, `registerDeepLinkListener`                                                  | `deepLinksCapability`, from `deepLinksPlugin`                                                                          |
| `animateShape`, `animateShapes`                                                                                     | `shapeAnimationCapability`, from `shapeAnimationPlugin`                                                                |
| `getSharedStyles`, `getSharedOpacity`, `setStyleForSelectedShapes` and the other style setters                      | `stylesCapability`, from `stylesPlugin`                                                                                |
| `getContentFromCurrentPage`, `putContentOntoCurrentPage`, `resolveAssetsInContent`, `moveShapesToPage`              | `contentTransferCapability`, from `contentTransferPlugin`                                                              |
| `select`, `selectAll`, `selectNone`, `getSelectionPageBounds`, `setFocusedGroup` and the other selection operations | `selectionCapability`, from `selectionPlugin`                                                                          |
| `setEditingShape`, `canEditShape`, `setCroppingShape`, `getRichTextEditor`                                          | `editingCapability`, from `editingPlugin`                                                                              |
| `editor.user`                                                                                                       | `userPreferencesCapability`, from `userPreferencesPlugin`                                                              |
| `getCurrentTheme`, `getColorMode` and the other theme methods                                                       | `themesCapability`, from `themesPlugin`                                                                                |
| `editor.inputs`                                                                                                     | `inputsCapability`, from `inputsPlugin`                                                                                |
| double, triple and quadruple clicks                                                                                 | `clickDetectionCapability`, from `clickDetectionPlugin`                                                                |
| hit testing (`getShapeAtPoint`, `getShapesAtPoint`) and brushing                                                    | `spatialIndexCapability`, from `spatialIndexPlugin`                                                                    |
| `editor.scribbles`                                                                                                  | `scribblesCapability`, from `scribblesPlugin`                                                                          |
| `editor.edgeScrollManager`                                                                                          | `edgeScrollCapability`, from `edgeScrollPlugin`                                                                        |
| `editor.overlays`                                                                                                   | `overlaysCapability`, from `overlaysPlugin`                                                                            |
| `editor.collaborators`, `getCollaborators`                                                                          | `collaboratorsCapability`, from `collaboratorsPlugin`                                                                  |
| `editor.performance`                                                                                                | `performanceCapability`, from `performancePlugin`. Without it, the editor emits no performance events.                 |
| `editor.fonts`                                                                                                      | `fontsCapability`, from `domFontsPlugin`. Without it, the editor renders and exports without waiting for fonts.        |
| `editor.textMeasure`                                                                                                | `textMeasurementCapability`, from `domTextMeasurementPlugin`                                                           |
| `registerExternalContentHandler`, `putExternalContent`, `externalContentHandlers`, asset handlers                   | `externalContentCapability`, from `externalContentPlugin`. The legacy handler map is the end of `externalContentSlot`. |
| `editor.focus()` and `editor.blur()` container focus                                                                | `containerFocusCapability`, from `domFocusPlugin`. The focused state stays in instance data.                           |
| the frame loop (`tick` and `frame` events)                                                                          | `animationFrameTickPlugin`. A headless editor gets ticks only when the caller emits them.                              |
| `getSvgElement`                                                                                                     | `svgExportCapability`, from `reactSvgExportPlugin`                                                                     |
| `getSvgString`, `toImage`, `toImageDataUrl`                                                                         | `imageExportCapability`, from `domImageExportPlugin`, which builds on `getSvgElement`                                  |
| `ShapeUtil.canSnap`                                                                                                 | the initial value of `canSnapToShapeSlot`                                                                              |
| `ShapeUtil.component`                                                                                               | a util without React calls its view from `shapeViewSlot` here, with `this.getView()`                                   |

`createDefaultPlugins` lives in `@tldraw/editor` (`react/defaultPlugins.ts`), because it includes the React plugins. `TldrawEditor` calls it directly. In `@tldraw/core`, `new Editor()` without `plugins` installs `createCorePlugins()`. The `@tldraw/editor` entry changes that default to `createDefaultPlugins()` with `setDefaultEditorPlugins`, so `new Editor()` works as before. This is a provisional seam: the default depends on which package was imported.

## React is an output layer

`@tldraw/editor` is the only package in this design that imports React. `reactRenderingPlugins` contributes the group shape view (`GroupShapeUtil` has no JSX) and provides SVG export.

A shape view (`TLShapeView`, contributed to `shapeViewSlot`) draws one shape type: `component`, and optionally `backgroundComponent`, `toSvg`, `toBackgroundSvg` and `getCanvasSvgDefs`. Each gets the shape and its util. A util calls the view from its render methods with `this.getView()`. The renderers still call the util's methods, so a subclass that overrides a render method, or calls `super`, keeps working. Two views for the same type throw.

A plugin draws a React layer in front of the canvas with `canvasLayerSlot`, for example comment pins. Layers render after the `InFrontOfTheCanvas` component, inside the editor's providers.

In `tldraw`, each default shape is split this way. For example, `HighlightShapeUtil.ts` imports no React, and `HighlightShapeView.tsx` has `highlightShapeView` and `highlightShapeViewPlugin`. A test walks the imports of every default util. `shared/PathBuilder.tsx` is the one allowed `.tsx` import, because its public `toSvg` returns JSX. The default views are in `defaultShapeViewPlugins`. Importing `tldraw` adds them to `createDefaultPlugins` with `registerDefaultPlugins`, so an editor built from `shapeUtils={defaultShapeUtils}` without the tldraw plugins still draws them. This is a provisional seam, like `setDefaultEditorPlugins`.

## Next steps

1. Replace `setDefaultEditorPlugins`, for example with an `Editor` subclass in `@tldraw/editor` that defaults to `createDefaultPlugins()`.
2. Let the `tldraw` shape utils import `@tldraw/core` instead of `@tldraw/editor`, so that a headless app can use them without React.
3. Lift more of the editor the same way.

## Commands

A command is something the user can do, with no UI: `undo`, `select-all`, `zoom-in`. The plugin that owns the behavior contributes the command to `commandSlot`, with an id, a label key, `run(source)` and an optional `can()`. It contributes the default keys to `keybindingSlot`. `commandsPlugin` holds them, and everything runs them by id through `commandsCapability`: menus, buttons, the command palette, `keyboardShortcutsPlugin` and code. `run` checks `can` and readonly, then `beforeCommandSlot`, which can cancel the command, then runs it and emits `command` on the editor.

`keyboardShortcutsPlugin` is a DOM plugin in `createDefaultPlugins`, so an app that replaces the tldraw UI keeps the command shortcuts. This means `<TldrawEditor>` with the default plugins now has them too. To turn them off, filter out the `keyboardShortcuts` plugin. It owns the editor's only shortcut listener. The tldraw UI registers its remaining action and tool shortcuts into it.

So far `undo`, `redo`, `select-all` and the zoom commands are commands. In the tldraw UI, their action entries only add presentation, such as an icon and a command palette group, and delegate to the command. The other actions are still UI actions. The UI records its analytics for commands from the `command` event, because a command can run without the UI. If `overrides.actions` or a `uiActionItemsSlot` contribution replaces one of these actions, menus use the replacement, but its keys still run the command.

## Shapes and tools in `tldraw`

`packages/tldraw` declares each default shape as a plugin, in `defaultShapePlugins`. A shape plugin has the shape util, the tool that creates the shape, and the bindings that the shape owns, so the `arrowShape` plugin also has the arrow binding. `defaultToolPlugins` has the tools that do not create a shape: select, hand, eraser, laser and zoom. `createTldrawPlugins()` is `createDefaultPlugins()` plus both lists, and `<Tldraw>` and `TestEditor` install it when they get no `plugins`.

The `shapeUtils`, `bindingUtils` and `tools` options replace a plugin record of the same type or id (`resolvePluginRecords`), so `shapeUtils={[MyGeoShapeUtil]}` replaces the geo util and keeps the geo tool. Two plugins that declare the same type throw. `defaultShapeUtils`, `defaultBindingUtils`, `defaultShapeTools` and `defaultTools` stay as typed lists for code that builds a store or an editor from them; a test checks that they match the plugins.

Each of these plugins also contributes its tool items to the UI through `uiToolItemsSlot`. A tool item is defined once, and the toolbar, the keyboard shortcuts, the shortcuts dialog and the command palette all use it. Where an item appears in the toolbar is a separate contribution, to `uiToolbarSlot`. The default toolbar shows its built-in layout first, then the plugin placements. A plugin that is left out takes its tool item, toolbar button and shortcut with it. For an editor that gets its tools from options instead of plugins, `useTools` falls back to the built-in tool items for the tools the editor has.

The plugins contribute their actions the same way, through `uiActionItemsSlot`: for example, the geo plugin has `select-geo-tool` and the frame plugin has `frame-selection`. An action that only works with a default shape or tool belongs to that shape's or tool's plugin. Actions that work with any shape, such as `download-original` for images and videos, stay built in. The action map keeps its usual order: a plugin action takes the place of the built-in action with its id, and other plugin actions come last. Menus place actions by id, and a menu item for an action that no plugin defines shows nothing. A plugin places its own actions in the default context menu and main menu through `uiContextMenuSlot` and `uiMainMenuSlot`. Those menus show the placements as one group after their built-in items, and a custom menu can show them with `PluginMenuItems`. For an editor without the tldraw plugins, `useActions` falls back to the built-in actions for the shapes and tools the editor has. The default paste and drop handlers skip content for a shape that the editor does not have, and pasted tldraw content keeps only the shapes and bindings that the editor can hold.

The shape utils still import React for their components, so the shape plugins are not headless. Next step 1 removes that.

## What is a plugin

| Feature                                                         | Where                                                      | Plugin                              |
| --------------------------------------------------------------- | ---------------------------------------------------------- | ----------------------------------- |
| Store, history, undo and redo                                   | core                                                       |                                     |
| Shape, binding and asset records and their operations           | core                                                       |                                     |
| Pages and page state: selected, hovered, editing ids            | core                                                       |                                     |
| Styles for the next shape, document settings, instance state    | core                                                       |                                     |
| The state chart                                                 | core                                                       | tools come from plugins and options |
| Rendering shapes and culling                                    | core                                                       |                                     |
| User preferences                                                | core plugin                                                | `userPreferencesPlugin`             |
| Commands, and the undo and redo commands                        | core plugin                                                | `commandsPlugin`                    |
| Themes                                                          | core plugin                                                | `themesPlugin`                      |
| Camera, viewport, zooming, animation, following                 | core plugin                                                | `cameraPlugin`                      |
| Event dispatch: batching, panning, pinch, wheel, modifier keys  | core plugin                                                | `eventDispatchPlugin`               |
| Input state                                                     | core plugin                                                | `inputsPlugin`                      |
| Double, triple and quadruple clicks                             | core plugin                                                | `clickDetectionPlugin`              |
| Hit testing and brushing (spatial index)                        | core plugin                                                | `spatialIndexPlugin`                |
| Snapping                                                        | core plugin                                                | `snappingPlugin`                    |
| Scribbles                                                       | core plugin                                                | `scribblesPlugin`                   |
| Edge scrolling                                                  | core plugin                                                | `edgeScrollPlugin`                  |
| Overlays                                                        | core plugin                                                | `overlaysPlugin`                    |
| Collaborators                                                   | core plugin                                                | `collaboratorsPlugin`               |
| Performance events                                              | core plugin                                                | `performancePlugin`                 |
| External content (paste, drop, embeds)                          | core plugin                                                | `externalContentPlugin`             |
| Shared styles and style setters                                 | core plugin                                                | `stylesPlugin`                      |
| Copy and paste content (duplicate page and move to page use it) | core plugin                                                | `contentTransferPlugin`             |
| Resizing, rotating and nudging shapes                           | core plugin                                                | `shapeTransformsPlugin`             |
| Creating, renaming and deleting pages                           | core plugin                                                | `pagesPlugin`                       |
| Grouping and ungrouping                                         | core plugin                                                | `groupingPlugin`                    |
| Duplicating shapes and pages                                    | core plugin                                                | `duplicationPlugin`                 |
| Deep links                                                      | core plugin                                                | `deepLinksPlugin`                   |
| Selection operations, selection bounds, focused group           | core plugin                                                | `selectionPlugin`                   |
| Editing and cropping a shape, the rich text editor              | core plugin                                                | `editingPlugin`                     |
| Text measurement                                                | DOM plugin, or `approximateTextMeasurementPlugin` headless | `domTextMeasurementPlugin`          |
| Fonts                                                           | DOM plugin                                                 | `domFontsPlugin`                    |
| Container focus                                                 | DOM plugin                                                 | `domFocusPlugin`                    |
| Keyboard shortcuts for commands                                 | DOM plugin                                                 | `keyboardShortcutsPlugin`           |
| Frame loop                                                      | DOM plugin                                                 | `animationFrameTickPlugin`          |
| Image export                                                    | DOM plugin                                                 | `domImageExportPlugin`              |
| SVG export and group rendering                                  | React plugins                                              | `reactRenderingPlugins`             |
| Default shapes, with their tools and bindings                   | `tldraw` plugins                                           | `defaultShapePlugins`               |
| Select, hand, eraser, laser and zoom tools                      | `tldraw` plugins                                           | `defaultToolPlugins`                |

## Commenting as a plugin

`@tldraw/commenting` exports `createCommentingPlugins(options)`, which is `commentingPlugin(options)` and `commentingViewPlugin`. The model plugin declares the comment record types, the configured comment tool, the `comment`, `toggle-comments` and `toggle-comments-sidebar` commands, and the anchor rules that keep threads on their shapes. It runs with no comments UI mounted. The view plugin draws `CanvasComments` in a canvas layer and adds the comment tool item. The app provides `commentingHostCapability`, which says who the viewer is. The `Commenting` example uses only plugins.

Open gaps that this showed:

- The schema is part of the plugin, so a sync server that imports a plugin for its records also imports its editor code. A data layer (records, migrations and server rules) that client and server share would fix this.
- The tldraw UI shows the comment quick action and context-menu item by tool id `comment`, behind the license check. A quick-actions placement slot, and tool placements in the context menu, would replace that. dotcom still uses the old commenting wiring, so the built-in items stay for now.
- The license check is React context, so the `comment` command cannot check it. The shortcut runs without a commenting license.
- There is no slot for a side panel, so the app still renders `CanvasCommentsSidebar` itself.
- `@tldraw/commenting` imports `tldraw` and React, so the model plugin is not headless in the package sense, even though it needs no UI to run.
