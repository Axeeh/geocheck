# Contributing

Thanks for helping. A report with the URL of a site where geocheck got
something wrong (a false alarm, or a problem it missed) is the most useful
contribution of all.

## Set up

```bash
git clone https://github.com/Axeeh/geocheck
cd geocheck
pnpm install
```

## Run the checks

```bash
pnpm run typecheck
pnpm test
pnpm run build
pnpm dev https://example.com   # run the CLI from source
```

Tests run against an in-memory fake site (`tests/helpers.ts`), so they need
no network and finish in under a second.

## Guidelines

- Checks are pure functions in `src/checks.ts`, from measured data to issues.
  Network access lives only in `src/fetch.ts`, `src/audit.ts` and
  `src/visibility/engines.ts`.
- An issue is a measurement: its message says what was seen and where. If
  something could not be measured (timeout, no answer), say so, never report
  it as missing.
- A new rule needs a stable id, a row in `docs/checks.md`, its weights in
  `docs/scores.md`, bilingual advice in `src/advice.ts` and a test.
- A new CLI option or public export is documented in `docs/cli.md` or
  `docs/library.md`. The README stays a short overview that links there.
- Keep runtime dependencies at zero.
- Add a test for every bug fix.
- No em dashes in docs or messages.

## Releasing (maintainers)

1. Bump `version` in `package.json`, update the `version` default in
   `action.yml` and in the Action table of `docs/cli.md`, and move the
   `Unreleased` entries of `CHANGELOG.md` under the new version.
2. Push `main`, then create and push an annotated release tag:
   `git tag -a vX.Y.Z -m "Release vX.Y.Z" && git push origin vX.Y.Z`.
   `.github/workflows/publish.yml` runs typecheck, tests and build, then
   publishes `@axeeh/geocheck` via npm OIDC Trusted Publishing with provenance.
3. Update the floating `v0` tag used by the GitHub Action so it points to the
   new release commit.
