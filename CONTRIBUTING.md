# Contributing

Thanks for helping improve Electron Stress Lab.

## Before opening a pull request

- Explain the user problem and the behavior you changed.
- Keep changes scoped; avoid mixing engine behavior, visual redesign, and packaging changes without a clear reason.
- Do not include real credentials, private endpoints, production payloads, or captured response data.
- Use a local or explicitly authorized target for any manual load check.
- Update the README or architecture notes when the public workflow changes.

## Local workflow

```bash
npm install
npm start
```

For packaging:

```bash
npm run dist:mac
npm run dist:win
npm run dist:linux
```

## Pull request checklist

- [ ] The change has a clear user-facing purpose.
- [ ] No secrets or private target data are included.
- [ ] Renderer and main-process boundaries remain intact.
- [ ] Documentation is updated when behavior or commands change.
- [ ] The description includes platform-specific impact, if any.

