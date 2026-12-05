# Performance testing

## Local canvas benchmarks

Run these commands from the repository root with dependencies and Google Chrome installed. Keep the machine awake, close busy applications and use the same power settings across runs.

```sh
pnpm bench --quick
pnpm bench --against main --scenario drag-many --size 1000
pnpm bench --scenario zoom --size 3500 --repeat 10 --trace
pnpm bench --compare .bench/<before>/working.json .bench/<after>/working.json --details
```

`pnpm bench` builds the current examples app, including local SDK edits. With `--against <git-ref>`, it installs and builds the reference in a temporary detached worktree and alternates the order of the two builds between repetitions. Both use the current checkout's driver and the same installed headless Chrome. The runner checks the WebGL renderer and rejects software fallback.

If pnpm tries to refresh the lockfile before starting a run and your dependencies are already installed, use `pnpm --config.verifyDepsBeforeRun=false bench`.

Each run writes local JSON under `.bench/<timestamp>/`. The files include the revision, working tree status, environment, individual samples and summaries. The runner saves after each measured sample, so check the sample counts if a run stopped early. It leaves CI baselines and analytics alone.

### Workloads

The default matrix covers 100, 1,000 and 3,500 shapes with the minimap closed and open. Each case gets one warm-up and five measured repetitions. `--quick` uses 1,000 shapes and two repetitions. Override either default with `--size` (100–4,000) or `--repeat`.

The driver creates a seeded mixed board at 1280 × 720 and schedules 90 browser inputs over 1.5 seconds. Use `--scenario` to select one interaction.

- `pan` moves the camera with wheel events.
- `zoom` uses Ctrl-wheel to zoom in and back out.
- `drag` moves one selected rectangle along a fixed path.
- `drag-many` follows the same path with 100 shapes selected.

The drag cases replace one generated shape with a solid rectangle so every run starts on the same target. The driver resets positions, selection and camera before each repetition and checks the resulting editor events and board state.

### Reading results

The table shows the median of each per-run metric and its median absolute deviation (MAD). A star flags a MAD above 10% of the median. A tilde marks a difference within twice the larger MAD. These are heuristics. Repeat close comparisons and check the raw samples, especially when frame times cluster at the refresh interval.

- Lower p95 and p99 frame times indicate fewer slow frames. The missed percentage estimates skipped refresh opportunities by rounding each animation frame interval to a multiple of the measured idle interval. These callbacks only approximate display presentation.
- Compare renderer main-thread CPU time alongside observed updates. Chrome can coalesce input under load. A cheaper run that processed fewer updates needs investigation.
- `--details` adds elapsed time, script, style and layout durations, heap sizes in MiB, visible shape counts, delivered inputs, long animation frame counts and other frame statistics. Heap readings fluctuate with garbage collection.
- `--trace` repeats each case separately under profiling. Open the compressed trace or CPU profile in Chrome DevTools. The user timing measure named `canvas interaction` isolates the workload from setup. Profiled repetitions are excluded from the summary.

Run the statistics tests with `pnpm --dir apps/examples test run bench/report.test.ts`.

## SDK performance dashboard

Run `pnpm bench:feed .bench/<timestamp>/working.json` from the repository root after a full run. Open `/perf` in the local dotcom app. Development and preview servers read the generated feed in `.bench/public` and fall back to the CDN for missing files.

The machine filter starts on the latest runner and applies to both run pickers and the history charts. Select **All machines** for cross-machine comparisons. Each runner stores a random ID in `~/.config/tldraw/benchmark-machine-id`. Keep this file across checkouts and leave it out of machine images. Runs from before machine IDs are grouped by CPU and marked **CPU only**. The feed includes the ID, CPU model, logical CPU count, memory, OS, Chrome version and viewport. It omits hostnames and serial numbers.

History plots each interaction over time. Hover or use the arrow keys to inspect a run across all four charts. Click or press Enter to select it. Changes are relative to the first visible result on the same machine. Board size compares workloads within the selected run.

When the feed includes historical builds, the sidebar lets you switch between recorded runs and historical commits. The historical series plots the commit date and keeps the actual measurement time in Run details. Compare results within each series because historical builds used a fixed test page and reconstructed dependencies. Before May 19, 2024, the editor limited shape creation to 2,000 per page. For those builds the harness loads the 3,500-shape stress case in batches through the store before measuring interactions.

The tldraw.com app loads the dashboard code and styles on demand at `/perf`. Opening it fetches the history of medians, cached for an hour in production. Expanding individual measurements fetches one immutable file for the selected run. Raw events, profiles and working tree paths stay local.

Expand **Historical microbenchmarks** in the historical series to compare validation throughput. The dashboard loads `micro.json` on demand. The reference Mac tests 13 dictionary cases and five numeric validators against historical SDK sources in production mode. Each trial runs in a fresh Node process, warms up for 100 batches and measures another 100. Dictionary batches contain 2,000 operations and numeric batches contain 100,000. The table shows all three trials and their median. Unchanged validation and utility sources with the same resolved dependencies share a measurement.

### Nightly runs on macOS

Schedule `internal/scripts/nightly-perf.sh` with launchd, using a dedicated checkout of `main` as the working directory. The job fast-forwards the checkout, installs dependencies and waits up to an hour for low CPU and memory pressure. It skips runs when the SDK, its runtime dependencies, the benchmark inputs, Chrome version and publishing mode match the last successful run. Remove `.bench/nightly-inputs` to force a fresh measurement. It saves results locally by default. Check the job log for skipped or failed runs.

To publish nightly results, supply `PERF_R2_ACCESS_KEY_ID` and `PERF_R2_SECRET_ACCESS_KEY` to the job and set `PERF_PUBLISH=1`. Use dedicated credentials for the CDN bucket. For a single clean reference run, add `--publish` to the feed command. It writes measurements before updating `perf/v1/history.json`. If another writer changed the index, retry the same command.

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
