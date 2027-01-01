# Electron Stress Lab builds

The app is configured for native installers on macOS, Windows, and Linux.

```bash
npm install
npm run dist:mac
npm run dist:win
npm run dist:linux
```

Artifacts are written to `dist/`:

- macOS: arm64 DMG
- Windows: x64 NSIS installer
- Linux: x64 AppImage and Debian package

The Windows and Linux targets are cross-build configurations. On macOS, Windows packaging may require Wine and the matching platform toolchain; run the platform-specific command on its native CI runner when cross-building is unavailable.

The shared application icon is `build/stress-mark.icns` for macOS and `build/stress-mark.png` for Windows/Linux. The UI stays in `app/`, while the load engine remains unchanged.

## GitHub Releases

Push a version tag such as `v1.0.0` to run the native build workflow. GitHub Actions packages macOS, Windows, and Linux installers, then attaches them to a GitHub Release automatically.

```bash
git tag v1.0.0
git push origin v1.0.0
```
