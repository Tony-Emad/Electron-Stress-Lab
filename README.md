<p align="center">
  <img src="docs/banner.png" alt="Electron Stress Lab workspace" width="100%" />
</p>

<h1 align="center">Electron Stress Lab</h1>

<p align="center">
  <strong>A native-feeling desktop HTTP load tester with a macOS Liquid Glass workspace.</strong><br/>
  Paste any browser cURL or endpoint URL, fire real local traffic, and inspect p50–p99 latency in seconds.
</p>

<p align="center">
  <a href="https://github.com/Tony-Emad/Electron-Stress-Lab/releases/latest">
    <img src="https://img.shields.io/github/v/release/Tony-Emad/Electron-Stress-Lab?style=for-the-badge&color=0A84FF&label=Release" alt="Latest Release" />
  </a>
  <a href="https://github.com/Tony-Emad/Electron-Stress-Lab/actions/workflows/build.yml">
    <img src="https://img.shields.io/github/actions/workflow/status/Tony-Emad/Electron-Stress-Lab/build.yml?style=for-the-badge&label=Build" alt="Build Status" />
  </a>
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-38BDF8?style=for-the-badge" alt="Platforms" />
  <img src="https://img.shields.io/badge/Electron-33-47848F?style=for-the-badge&logo=electron&logoColor=white" alt="Electron" />
  <a href="https://github.com/Tony-Emad/Electron-Stress-Lab/stargazers">
    <img src="https://img.shields.io/github/stars/Tony-Emad/Electron-Stress-Lab?style=for-the-badge&color=FBBF24" alt="GitHub Stars" />
  </a>
</p>

<p align="center">
  <a href="#-download">Download</a> ·
  <a href="#-features">Features</a> ·
  <a href="#-keyboard-shortcuts">Shortcuts</a> ·
  <a href="#-run-from-source">Build from Source</a>
</p>

---

If you found this while searching for a **desktop HTTP load tester**, **API stress tester**, **cURL benchmark tool**, **local REST performance tester**, or a way to measure **p50/p95/p99 latency** without a cloud account, Electron Stress Lab is built for that workflow. It accepts browser **Copy as cURL** commands and turns them into repeatable local runs for debugging an API, checking concurrency, or comparing endpoint performance.

## Why Electron Stress Lab?

Most API load checks start with **Copy as cURL** from Chrome DevTools — and quickly turn into messy terminal scripts or heavyweight cloud tools. **Electron Stress Lab** gives you a fast, 100% local desktop workspace that preserves your exact headers, auth tokens, and request bodies while giving you real-time telemetry, latency percentiles, and persistent run history.

---

## ✨ Features

- **Native Liquid Glass UI** — Translucent macOS vibrancy, floating frosted panes, subtle specular rim lighting, and crisp `tabular-nums` typography.
- **cURL-First Workflow** — Paste full browser `"Copy as cURL"` commands (headers, auth tokens, JSON/form bodies preserved automatically) or add multiple targets in one run.
- **Single URL Mode** — Rapidly benchmark any endpoint with `Concurrent`, `Fixed`, `Duration`, or open-loop `Arrival rate` profiles.
- **Flexible Fire Modes** — Hammer endpoints with **Spike** (all at once), **Bulk** (controlled waves of N), or **Sequential** (one by one).
- **Real-Time Telemetry & Percentiles** — Success rate, throughput (RPS), `min / avg / p50 / p90 / p95 / p99 / max` latency spectrum, HTTP `2xx/3xx/4xx/5xx` & timeout breakdown, request-level inspection table, and main-process event-loop health.
- **Smart Auto-Timeout** — Optional warm-up probe measures baseline latency and sets an intelligent client timeout guardrail automatically.
- **Repeat & Built-in Scheduler** — Run continuously until stopped or automate recurring load tests on a custom interval.
- **100% Local & Private** — No cloud accounts, no telemetry, no external runners. All requests and history stay strictly on your machine.

---

## ⬇️ Download

Pre-built native installers for **macOS**, **Windows**, and **Linux** are automatically published on [**GitHub Releases**](https://github.com/Tony-Emad/Electron-Stress-Lab/releases/latest):

| Platform | Package | Architecture | Download |
| :--- | :--- | :--- | :--- |
| **macOS** | `.dmg` Installer | Apple Silicon (`arm64`) | [Download Latest](https://github.com/Tony-Emad/Electron-Stress-Lab/releases/latest) |
| **Windows** | `.exe` NSIS Installer | `x64` | [Download Latest](https://github.com/Tony-Emad/Electron-Stress-Lab/releases/latest) |
| **Linux** | `.AppImage` / `.deb` | `x64` | [Download Latest](https://github.com/Tony-Emad/Electron-Stress-Lab/releases/latest) |

<details>
<summary><strong>Installation Notes (macOS / Windows / Linux)</strong></summary>

- **macOS:** Open the `.dmg`, drag **Electron Stress Lab** into **Applications**, and launch. *(Since builds are community/ad-hoc signed, if macOS Gatekeeper prompts on first open, right-click → Open or run `xattr -cr "/Applications/Electron Stress Lab.app"`.)*
- **Windows:** Run the `.exe` installer and launch from the Start Menu or Desktop shortcut.
- **Linux (AppImage):**
  ```bash
  chmod +x electron-stress-lab-*.AppImage
  ./electron-stress-lab-*.AppImage
  ```
- **Linux (Debian/Ubuntu):**
  ```bash
  sudo apt install ./electron-stress-lab-*.deb
  ```

</details>

---

## 📈 Load Profiles & Generator Telemetry

Single URL mode has four profiles for different test questions:

| Profile | Behavior | Best for |
| :--- | :--- | :--- |
| **Concurrent** | Keeps N requests in flight until the total is reached. | Closed-loop concurrency checks |
| **Fixed** | Sends a known total of requests. | Small repeatable samples |
| **Duration** | Keeps N concurrent workers running for a time window. | Sustained closed-loop traffic |
| **Arrival rate** | Schedules request starts at a fixed requests-per-second rate, independent of response completion. | Open-loop traffic and coordinated-omission-aware latency checks |

For an arrival-rate run, open **Single URL**, choose **Arrival rate**, then set:

- **Rate (RPS)** — the intended request start rate.
- **Duration** — how long the scheduler should launch requests.
- **Timeout** — the per-request response guardrail.

The results view makes the difference between the target and the generator visible:

- **Offered rate** is the requested schedule rate; **Throughput** is what completed over the run.
- **Latency** is measured from the intended send time, not only from when the local process starts the socket.
- **Schedule lag** shows how late the local scheduler started a request compared with its intended time.
- **Generator health** reports the Electron main-process event-loop p95/max delay, helping identify when the load generator—not the API—is under pressure.

All request execution stays in Electron's main process. The renderer is responsible for controls, progress, history, and result presentation.

---

## ⌨️ Keyboard Shortcuts

| Shortcut (macOS / Win-Linux) | Action |
| :--- | :--- |
| `⌘R` or `⌘↵` (`Ctrl+R` / `Ctrl+Enter`) | Run load test |
| `Esc` or `⌘.` (`Ctrl+.`) | Stop active run |
| `⌘\` (`Ctrl+\`) | Toggle History sidebar |
| `⌘1` / `⌘2` / `⌘3` | Focus Composer / History / Results |

---

## 🛠 Run from Source

### Requirements
- **Node.js 20+** and `npm`

```bash
git clone https://github.com/Tony-Emad/Electron-Stress-Lab.git
cd Electron-Stress-Lab
npm install
npm start
```

### Build Native Installers

```bash
npm run dist:mac     # macOS arm64 DMG
npm run dist:win     # Windows x64 NSIS EXE
npm run dist:linux   # Linux x64 AppImage & DEB
```

See [BUILDING.md](BUILDING.md) and [docs/architecture.md](docs/architecture.md) for packaging and architecture details.

---

## 🛡 Safety & Authorization

> **Only test systems you own or have explicit written permission to test.** Load testing can degrade production services, trigger rate limits, incur cloud costs, or mutate server state.

---

## 🤝 Contributing

Bug reports, feature ideas, and pull requests are welcome! Check [CONTRIBUTING.md](CONTRIBUTING.md) and [CHANGELOG.md](CHANGELOG.md) to get started.

If you find **Electron Stress Lab** useful, consider giving it a **⭐ Star** on GitHub — it helps more developers discover the project!

---

## 📄 License

Copyright © 2027 Tony Emad. All rights reserved. See [LICENSE](LICENSE) for details.
