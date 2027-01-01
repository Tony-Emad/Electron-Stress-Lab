# Changelog

All notable changes to **Electron Stress Lab** are documented in this file.

## [1.1.0] - 2027-01-01

### Added
- **Native macOS Liquid Glass UI Redesign:** Unified translucent `hiddenInset` titlebar, floating frosted glass panes, subtle chromatic refraction, cursor-reactive specular highlights, and silky micro-animations.
- **Multi-Pane Desktop Workspace:** Collapsible left Run History sidebar (`⌘\`) + draggable vertical split between Request Composer and Results (`double-click` to reset).
- **Live Running Telemetry View:** Real-time spinner, phase status, live elapsed stopwatch, animated progress bar, and automatic warning hint for slow/streaming (SSE) endpoints.
- **Native macOS Menus & Context Menu:** Full `App`, `Edit` (`⌘C/V/X/A/Z`), and `Window` menus plus right-click Cut/Copy/Paste/Select All support.
- **Cross-Platform Titlebar Polish:** Adaptive toolbar spacing for macOS traffic lights vs. Windows/Linux native frames.

### Fixed
- Warm-up auto-timeout probes now bail immediately on timeout/cancellation instead of waiting 3× timeout on streaming or unresponsive endpoints.
- Resolved `⌘R` shortcut conflict between Run and Reload, and removed global `Escape` menu capture.
- Included `max_parallel` in cURL run config so Results metadata displays actual concurrency.
- Replaced blocking `window.alert()` / `window.confirm()` dialogs with non-blocking glass toasts and inline two-step confirmation.

## [1.0.2] - 2027-01-01
- Updated macOS GitHub Actions release runner.

## [1.0.1] - 2027-01-01
- Fixed downloadable installer releases across macOS, Windows, and Linux.

## [1.0.0] - 2027-01-01
- Initial release of Electron Stress Lab with cURL targets, Single URL mode, Spike/Bulk/Sequential fire modes, warm-up timeout estimation, scheduler, and local run history.
