# Electron Stress Lab

> A focused desktop workspace for sending controlled HTTP load against APIs you own or are authorized to test.

[![Build](https://github.com/Tony-Emad/Electron-Stress-Lab/actions/workflows/build.yml/badge.svg)](https://github.com/Tony-Emad/Electron-Stress-Lab/actions/workflows/build.yml)
[![License: All rights reserved](https://img.shields.io/badge/license-All%20rights%20reserved-bb334d.svg)](LICENSE)
[![Electron](https://img.shields.io/badge/runtime-Electron-47848f.svg)](https://www.electronjs.org/)

Electron Stress Lab is a local, visual load-testing tool for API developers. Paste complete cURL commands or provide one endpoint, shape the traffic, run it from your own machine, and inspect response rate, errors, latency percentiles, and request-level results.

<p align="center">
  <img src="app/assets/stress-mark.png" width="180" alt="Electron Stress Lab mark" />
</p>

## Why it exists

Many API checks start as a cURL command and end up scattered across terminals and one-off scripts. Electron Stress Lab keeps that workflow in one place while preserving the request details that matter: method, headers, body, timeout behavior, concurrency, and a repeatable run history.

## Features

- cURL-first request definitions with headers and bodies preserved.
- Single-URL mode for a fast endpoint-focused load check.
- Spike, bulk, and sequential fire modes.
- Fixed-request, concurrency, and duration-based URL runs.
- Optional warm-up timeout estimation with an explicit timeout limit.
- Repeat-until-stopped runs and a lightweight recurring scheduler.
- Local-only execution with no required cloud account or hosted test runner.
- Run history with success rate, throughput, latency percentiles, and request details.
- Native-feeling macOS shell with matching Windows and Linux packaging targets.

## Safety and authorization

Only test systems you own or have explicit permission to test. Load testing can degrade a service, trigger rate limits, create costs, or change server state.

Electron Stress Lab keeps live non-`GET`/`HEAD` cURL requests behind a confirmation dialog. That safeguard is not a substitute for authorization, staging environments, rate limits, or an agreed test window.

## Quick start

### Requirements

- Node.js 20 or newer
- npm
- macOS, Windows, or Linux for development

### Run from source

```bash
git clone https://github.com/Tony-Emad/Electron-Stress-Lab.git
cd Electron-Stress-Lab
npm install
npm start
```

Add a complete cURL command, choose the traffic mode, review the planned request count, and select **Run load test**. Results stay local to the app profile.

## Build installers

```bash
npm run dist
npm run dist:mac
npm run dist:win
npm run dist:linux
```

Artifacts are written to `dist/`. The current configuration targets macOS arm64 DMG, Windows x64 NSIS, and Linux x64 AppImage plus Debian package. See [BUILDING.md](BUILDING.md) for platform notes and CI behavior.

## Downloads

Download the latest native installers from [GitHub Releases](https://github.com/Tony-Emad/Electron-Stress-Lab/releases/latest). Release builds are generated on native GitHub Actions runners for each platform.

### macOS

1. Download the `.dmg` file.
2. Open it and drag **Electron Stress Lab** into **Applications**.
3. Open the app from Applications. The current release target is Apple Silicon arm64.

### Windows

1. Download the `.exe` installer.
2. Run it and choose an installation folder if needed.
3. Launch **Electron Stress Lab** from the Start menu or desktop shortcut.

### Linux

For AppImage:

```bash
chmod +x electron-stress-lab-*.AppImage
./electron-stress-lab-*.AppImage
```

For Debian/Ubuntu:

```bash
sudo apt install ./electron-stress-lab-*.deb
```

## Basic usage

1. Choose **cURL targets** and paste a complete cURL command, or switch to **Single URL**.
2. Set the number of requests and choose `Spike`, `Bulk`, or `Sequential` fire mode.
3. Review the planned request count and timeout guardrail.
4. Select **Run load test** and watch progress in the command bar.
5. Open **Run history** to compare runs, then select a snapshot to inspect latency and request-level details.

For the complete walkthrough, see [docs/usage.md](docs/usage.md).

Start with a staging endpoint and a small request count. Increase pressure gradually while watching error rate and p95/p99 latency.

## Project layout

```text
app/       Electron main process, preload bridge, renderer, engine, styles, and assets
build/     Installer icons
docs/      Architecture and release notes
```

Read [docs/architecture.md](docs/architecture.md) before changing the engine or IPC contract.

## Development principles

- Keep traffic execution local and explicit.
- Preserve the original request semantics when parsing cURL.
- Make destructive or state-changing requests visible to the user.
- Keep the renderer isolated from Node.js through the preload bridge.
- Prefer small, reviewable changes with clear user-facing behavior.

## Contributing

Bug reports, focused feature requests, documentation improvements, and pull requests are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md), then use the issue templates when opening a GitHub issue.

## License

Copyright © 2027 Tony Emad. All rights reserved. This repository is public for inspection, discussion, and GitHub forking, but no license is granted to copy, modify, redistribute, or use the software commercially without written permission. See [LICENSE](LICENSE).
