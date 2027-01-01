# Architecture

## Runtime boundaries

Electron Stress Lab has three runtime layers:

1. `app/main.js` owns the Electron window, native menus, history persistence, IPC handlers, and the stress-run lifecycle.
2. `app/preload.js` exposes a deliberately small `window.api` bridge while keeping renderer context isolation enabled.
3. `app/renderer.js` owns the interface, form state, navigation, progress display, and rendering of saved results.

The load engine lives in `app/engine.js` and runs in the main process. The renderer sends a validated run options object through IPC and receives progress events plus a summarized result.

## Request flow

```text
User input
  -> renderer builds run options
  -> preload bridge
  -> main process IPC handler
  -> engine parses cURL and creates a request plan
  -> HTTP/HTTPS agents execute the plan locally
  -> engine summarizes rows and percentiles
  -> history is persisted locally
  -> renderer updates history and run details
```

## Load modes

- cURL mode supports `sequential`, `bulk`, and `spike` execution.
- URL mode supports `fixed`, `concurrency`, `duration`, and open-loop `arrival_rate` runs.
- Arrival-rate rows retain the intended schedule time, actual request start time, queue delay, and total latency from the intended send time.
- URL runs record `perf_hooks.monitorEventLoopDelay()` telemetry from the Electron main process alongside API percentiles.
- Baseline and live request paths remain in the engine for explicit internal workflows.

## Persistence

Run history is stored as JSON under Electron's `userData` directory. The repository does not require a hosted database, API key, telemetry service, or cloud runner.

## Packaging

`electron-builder` packages the `app/` directory and `package.json`. Platform-specific icons live under `build/`. The packaging matrix is documented in [BUILDING.md](../BUILDING.md) and exercised by the GitHub Actions workflow on native runners.
