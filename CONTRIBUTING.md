# Contributing to Shelly Cloud MCP

Thank you for contributing to `shelly-cloud-mcp`!

## GitFlow Branching Model

This repository follows **GitFlow**:

- **`develop` (default branch):** Primary integration branch for ongoing development. All feature and fix pull requests target `develop`.
- **`main` (stable release branch):** Always reflects the latest stable, production-ready release. Every release on `main` is tagged with Semantic Versioning (`vX.Y.Z`).

### Branch Naming & Lifecycle

1. **Features & Enhancements (`feature/*`):**
   - Branch off `develop`: `git checkout develop && git pull && git checkout -b feature/<short-name>`
   - Open a Pull Request targeting `develop`.
2. **Releases (`release/vX.Y.Z`):**
   - Branch off `develop` when preparing a release.
   - Bump versions in `package.json` and `.cursor-plugin/plugin.json`, update changelog/docs, and verify CI.
   - Merge `release/vX.Y.Z` into `main`, tag `vX.Y.Z` on `main` (which triggers the GitHub Release / npm workflow), and back-merge `main` into `develop`.
3. **Hotfixes (`hotfix/*`):**
   - Branch off `main` for urgent production fixes.
   - Merge into `main`, tag the patch release (`vX.Y.Z`), and back-merge into `develop`.

## Local Quality Bar

All pull requests must pass CI on Node.js 20 and 22 with **zero warnings and zero deprecations**:

```bash
npm ci
npm run typecheck
npm run lint
npm run build
npm test
npm run smoke
```

## Security & Secrets

- Never commit Shelly Cloud server URIs, `SHELLY_CLOUD_AUTH_KEY` values, or tokens.
- All automated tests must use mocked HTTP responses and run offline without credentials.
