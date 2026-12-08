# Performance testing

## SDK microbenchmarks

Run `pnpm bench` (also available as `pnpm bench:micro`) from the repository root. The runner bundles the production SDK and times synchronous operations in Node. jsdom provides a container for the editor. These cases run without Playwright, Chrome or a mounted React canvas. It covers the editor (bounds, arrow bindings, hit testing, spatial queries, shape edits and camera paths), signals, the store (writes, snapshots and schema validation) and sync. Use `pnpm bench:canvas` for interaction and frame timings.

```sh
pnpm bench --quick
pnpm bench --time-only
pnpm bench --filter "spatial index" --repeat 25
pnpm bench --compare .bench/<before>/micro.json .bench/<after>/micro.json
```

By default the runner finishes all speed measurements before it enables memory profiling. Both passes report the median and median absolute deviation (MAD) across 15 batches per case, or five with `--quick`. Use `--repeat` to set the batch count for both passes. Repeat close comparisons on the same machine and Node version.

The speed pass warms up each case. Small operations use calibrated batches of alternating inputs. Larger edits and camera paths run once per sample with separate setup and checks. It reports nanoseconds per operation, with setup and result checks outside the timer. Use `--time-only` to stop here.

The memory pass creates fresh fixtures, warms them up and reuses the calibrated batch sizes. It reports two different measurements in bytes per operation.

- **Estimated allocations** cover the JavaScript objects allocated on the benchmark call stack, including temporary objects that V8 collects during the batch. V8 samples roughly every 16 KiB and weights the samples to estimate total bytes. A zero median can mean sampling missed small allocations. The profiler does not give an exact object count.
- **Post-GC heap change** measures the live JavaScript heap of the Node process after forced garbage collection before and after each batch, with the fixture still alive. Other allocations and cache cleanup can affect this number, and it can be negative. Look for repeatable growth before investigating a leak. Native and GPU memory are outside the measurement.

Each run saves individual samples, environment and revision locally in `.bench/<timestamp>/micro.json`. Comparisons match cases by name and still accept timing-only reports. A negative percentage means less time or fewer allocated bytes. The runner adds each completed report to the local dashboard. To import an older report, run `pnpm bench:feed .bench/<timestamp>/micro.json`.

Use `pnpm bench --filter editor` for reading order, deselection, ancestor checks, keyboard navigation, sparse and overlapping hits, ordered brush candidates and frame reparenting. The selection hit case includes moving an unrelated shape. The creation case adds 200 shapes to a populated page with 20 frames. Frame cases use a fixed heading size because jsdom cannot measure text layout. The translation case observes selection bounds and the rendering list for up to 2,000 selected shapes. Switching between Select and Hand on labelled shapes measures the editor state transitions only. React label updates and painting are outside the measurement. The dashboard groups reading order and navigation under Accessibility and shows Selection and Snapping separately.

Use `pnpm bench --filter documents` to load a parsed snapshot into a fresh editor and resolve the rendering list and every shape’s page bounds. Setup creates the editor and parses the JSON before timing. Compare rectangles with diagrams where one in ten shapes is an arrow bound at both ends, up to 10,000 shapes. The drawing cases load up to 1,000 mouse strokes. The post-GC heap change includes the editor’s live caches.

Use `pnpm bench --filter freehand` for synthetic mouse strokes (96 points) and pressure-sensitive pen strokes (500 points). A hit pass queries every stroke directly. Both cases prepare fresh geometry before timing, and the repeat case also runs one untimed pass. Separate cases recompute rotated bounds, resize a selection of up to 300 strokes, and extend a draw or highlight stroke from 400 to 500 points. Extension reports time per added point including SVG path generation. A stand-in for the browser’s `Path2D` captures the generated string without parsing or painting it. Highlights request the path twice per update to exercise cache reuse.

Use `pnpm bench --filter snapping` to measure one translation snap. The row, grid and diagonal cases move one target before each timed call so the editor rebuilds its snap targets and gaps. The row also has a repeated drag case that reuses the cached gaps. All targets stay in view. Each sample checks the resulting alignment and guides outside the timer.

Use `pnpm bench --filter arrows` to measure binding work. Each move keeps every arrow’s geometry observed, so the editor can update any affected arrow. The suite compares three graphs and a layout command.

- A hub connects directly to 10, 100 or 500 shapes.
- Two connected rings have the same number of spokes. Each inner shape also connects to both neighbors and its outer counterpart. The outer shapes connect around their own ring. The largest case has 1,001 shapes joined by 2,000 arrows.
- A ring grows while the moving shape keeps four connections.
- The layout case stacks independent pairs of shapes, each joined by an arrow.

Use `pnpm bench --filter shapes` for batches of 100, 1,000 and 10,000 rectangles. Each sample times one create, move, resize, delete, undo or redo. Resize doubles the combined bounds in one transaction. Undo and redo apply to a deletion. The runner restores the inputs before each sample and checks the resulting geometry afterwards.

Use `pnpm bench --filter sync` for 1 to 10,000 changed shapes. The diff case builds the network diff a client sends for a store change. The room case pushes that change from one session to an in-memory room and broadcasts it to a second session, including JSON serialization of every message. The runner prepares alternating diffs before timing, flushes each push without waiting for the debounce timer, and checks the replies after timing. This case has a new name because earlier runs included diff construction and reply verification.

Use `pnpm bench --filter camera` to pan and zoom across fixed scenes of 100, 1,000 and 3,500 shapes. Each sample follows a 60-step path in a 1,280 × 720 viewport. Every step sets the camera, resolves culling and reads the rendering list. Results are per step. No React canvas is mounted, so input scheduling, painting and rasterization are excluded.

To add a case, register it in [cases.ts](../../bench/micro/cases.ts). The dashboard groups names of the form `category / operation / 100 shapes` and treats the final size as optional. Use `createBatch` for alternating inputs or return a `SingleSample` when each measurement needs fresh inputs. Keep setup and checks outside the measured operation. Give the case a new name if the work being measured changes.

## Local canvas benchmarks

Run these commands from the repository root with dependencies and Google Chrome installed. Keep the machine awake, close busy applications and use the same power settings across runs.

```sh
pnpm bench:canvas --quick
pnpm bench:canvas --against main --scenario drag-many --size 1000
pnpm bench:canvas --scenario zoom --size 3500 --repeat 10 --trace
pnpm bench:canvas --compare .bench/<before>/working.json .bench/<after>/working.json --details
```

`pnpm bench:canvas` builds the current examples app, including local SDK edits. With `--against <git-ref>`, it installs and builds the reference in a temporary detached worktree and alternates the order of the two builds between repetitions. Both use the current checkout's driver and the same installed headless Chrome. The runner checks the WebGL renderer and rejects software fallback.

If pnpm tries to refresh the lockfile before starting a run and your dependencies are already installed, use `pnpm --config.verifyDepsBeforeRun=false bench:canvas`.

Each run writes local JSON under `.bench/<timestamp>/`. The files include the revision, working tree status, environment, individual samples and summaries. The runner saves after each measured sample, so check the sample counts if a run stopped early. It leaves CI baselines and analytics alone.

### Workloads

The default matrix covers 100, 1,000 and 3,500 shapes with the minimap closed and open. Each case gets one warm-up and five measured repetitions. `--quick` uses 1,000 shapes and two repetitions. Override either default with `--size` (100–4,000) or `--repeat`.

The driver creates a seeded mixed board at 1280 × 720 and schedules 90 browser inputs over 1.5 seconds. Use `--scenario` to select one interaction.

- `pan` moves the camera with wheel events.
- `zoom` uses Ctrl-wheel to zoom in and back out.
- `drag` moves one selected rectangle along a fixed path.
- `drag-many` follows the same path with 100 shapes selected.
- `resize` and `resize-many` drag the bottom-right selection handle along the same path.
- `rotate` and `rotate-many` drag the bottom-right rotation handle along the same path.

The pointer cases replace one generated shape with a solid rectangle so every run starts on the same target. Resize and rotate center the camera on the handle so it stays on screen with 100 shapes selected. The driver resets shapes, selection and camera before each repetition and checks the resulting editor events and board state. Runs recorded before resize and rotate were added only include the first four scenarios.

### Reading results

The table shows the median of each per-run metric and its median absolute deviation (MAD). A star flags a MAD above 10% of the median. A tilde marks a difference within twice the larger MAD. These are heuristics. Repeat close comparisons and check the raw samples, especially when frame times cluster at the refresh interval.

- Lower p95 and p99 frame times indicate fewer slow frames. The missed percentage estimates skipped refresh opportunities by rounding each animation frame interval to a multiple of the measured idle interval. These callbacks only approximate display presentation.
- Compare renderer main-thread CPU time alongside observed updates. Chrome can coalesce input under load. A cheaper run that processed fewer updates needs investigation.
- `--details` adds elapsed time, script, style and layout durations, heap sizes in MiB, visible shape counts, delivered inputs, long animation frame counts and other frame statistics. Heap readings fluctuate with garbage collection.
- `--trace` repeats each case separately under profiling. Open the compressed trace or CPU profile in Chrome DevTools. The user timing measure named `canvas interaction` isolates the workload from setup. Profiled repetitions are excluded from the summary.

Run the statistics tests with `pnpm --dir apps/examples test run bench`.

## SDK performance dashboard

Open `/perf` for **Microbenchmarks** from `pnpm bench`. Use the runtime menu to switch between Node and older Chrome results when both are available. **Interactions** shows canvas reports from `pnpm bench:canvas`.

In **History**, each row shows one measurement across time. Hover or use the arrow keys to preview the same run across rows. Click a point or press Enter to select the run and open its chart in a dialog. Click a row label to inspect that metric without changing the run. The dialog links to the measured revisions and their GitHub comparison. A change between measurements can span several commits, and local edits are absent from GitHub. Choose **Start of range** from the reference menu to compare with the first matching run in view. Select **Previous**, **7 days ago** or **30 days ago** to set the reference to the last matching measurement on or before that date. The table shows the actual dates, even for runs outside the visible range.

For interactions, choose the board size and, for resize, rotate and translate, whether one or 100 shapes are selected. Each metric uses the same scale with the minimap closed and open. The three frame times also share a scale. **Board size** compares sizes within the selected run.

For microbenchmarks, choose time, estimated allocations or post-GC heap change. The overview scales each input size separately to show its trend. Shading shows the median ± one median absolute deviation (MAD). The ≈ marker flags changes within twice the larger deviation. The dialog compares all visible input sizes on one axis. When the slowest visible time is at least 100 times the fastest, this axis uses a logarithmic scale so the fastest points stay visible. Filtered runs contribute only to cases they measured.

Both sections compare against the previous run with a matching environment by default. Use **Compare with** to choose a different reference. Press ⌘/ or Ctrl+/, or use the button in the header, to switch between light and dark mode. The dashboard remembers the choice separately from the editor's theme.

After a full canvas run, run `pnpm bench:feed .bench/<timestamp>/working.json` from the repository root to add it to the local dashboard. Development and preview servers combine the local history in `.bench/public` with published runs from the CDN, counting each run ID once. Local runs remain available if the CDN is offline. Nothing is uploaded by viewing the dashboard.

The machine filter starts on **All machines** and applies to the run pickers and the history charts. Each runner stores a random ID in `~/.config/tldraw/benchmark-machine-id`. Keep this file across checkouts and leave it out of machine images. Runs from before machine IDs are grouped by CPU and marked **CPU only**. The feed includes the ID, CPU model, logical CPU count, memory, OS and runtime version. Browser runs also include the viewport. It omits hostnames and serial numbers.

Historical builds appear in the same timeline as recorded runs, plotted at their commit date. Run details keep the actual measurement time. Historical canvas builds used a fixed test page and reconstructed dependencies, so check the machine and browser in Run details before comparing one with a recorded run. Before May 19, 2024, the editor limited shape creation to 2,000 per page. For those builds the harness loads the 3,500-shape stress case in batches through the store before measuring interactions.

The tldraw.com app loads the dashboard code and styles on demand at `/perf`. Opening it fetches the history of medians, cached for an hour in production. Expanding individual measurements fetches one immutable file for the selected run. Raw events, profiles and working tree paths stay local.

When the canvas history includes historical builds, expand **Historical microbenchmarks** below the measurements to compare validation throughput. The dashboard loads `micro.json` on demand. The reference Mac tests 13 dictionary cases and five numeric validators against historical SDK sources in production mode. Each trial runs in a fresh Node process, warms up for 100 batches and measures another 100. Dictionary batches contain 2,000 operations and numeric batches contain 100,000. The table shows all three trials and their median. Unchanged validation and utility sources with the same resolved dependencies share a measurement.

### Nightly runs on macOS

Schedule `internal/scripts/nightly-perf.sh` with launchd, using a dedicated checkout of `main` as the working directory. The job fast-forwards the checkout, installs dependencies and waits up to an hour for low CPU and memory pressure. It skips runs when the SDK, its runtime dependencies, the benchmark inputs, Node version and publishing mode match the last successful run. Remove `.bench/nightly-inputs` to force a fresh measurement. The job runs only the SDK microbenchmarks and saves the results locally by default. Run `pnpm bench:canvas` separately for interaction and frame timings. Check the job log for skipped or failed runs.

To publish after deployment, supply `PERF_R2_ACCESS_KEY_ID` and `PERF_R2_SECRET_ACCESS_KEY` to the job and set `PERF_PUBLISH=1`. Use dedicated credentials for the CDN bucket. For a single clean reference run, add `--publish` to the feed command. Both suites write individual measurements before updating their indexes. SDK microbenchmarks use `perf/v1/sdk.json` and canvas interactions use `perf/v1/history.json`. If another writer changed the index, retry the same command.

## CI performance tests

Run these commands from `apps/examples`.

FPS performance tests for tldraw to detect regressions and track improvements.
These are tracked in https://eu.posthog.com/project/45972/insights/ZdpGyj1r

```bash
# Run all performance tests
pnpm e2e-perf

# With UI
pnpm e2e-perf-ui
```

Baselines are automatically created on first run.

### Regression detection

The baseline comparison fails when average FPS drops by more than 15%. It warns when average FPS improves by more than 10%. Individual tests also have absolute FPS checks.

Results compared against baselines in `baselines/fps-baselines.json`.

### Configuration

#### Environment variables

When `PERFORMANCE_ANALYTICS_ENABLED` enabled, sends performance metrics and regression alerts to PostHog.

```bash
# Analytics (optional)
PERFORMANCE_ANALYTICS_ENABLED=true
POSTHOG_PROJECT_KEY=your-key

# CI context
GIT_COMMIT=abc123
GIT_BRANCH=main
```
