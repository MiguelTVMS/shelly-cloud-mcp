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
   - Bump versions in `package.json` and `.cursor-plugin/plugin.json`, and verify CI.
   - Rename the `## [Unreleased]` heading in `CHANGELOG.md` to `## [X.Y.Z] - YYYY-MM-DD` (and add a fresh empty `## [Unreleased]` above it). The release workflow publishes that section as the GitHub Release notes, followed by GitHub's auto-generated list of merged changes. If no section matches the tag, it falls back to the auto-generated notes only. Every release must have clear notes summarizing the main changes.
   - Merge `release/vX.Y.Z` into `main`, tag `vX.Y.Z` on `main` (which triggers the GitHub Release / npm workflow), and back-merge `main` into `develop`. The release workflow publishes to npm with **npm Trusted Publishing (OIDC)** and provenance: no `NPM_TOKEN` secret is stored in the repository; npmjs.com trusts `MiguelTVMS/shelly-cloud-mcp` / `.github/workflows/release.yml` directly.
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
npm run test:coverage   # Vitest + v8 coverage, minimum 90% for statements, branches, functions and lines
npm run smoke
```

A committed `pre-push` hook (`.githooks/pre-push`, enabled automatically by `npm install` through the `prepare` script, or manually with `git config core.hooksPath .githooks`) runs `npm run lint`, `npm run typecheck`, `npm run test:coverage` and `npm run build` before every push and aborts the push if any step fails.

## Security & Secrets

- Never commit Shelly Cloud server URIs, `SHELLY_CLOUD_AUTH_KEY` values, or tokens.
- All automated tests must use mocked HTTP responses and run offline without credentials.
