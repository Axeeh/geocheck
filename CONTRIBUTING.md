# Contributing

Thank you for helping. You do not need to write code to make geocheck better.

## Report a wrong result

A page where geocheck got something wrong is the most useful contribution of all,
whether it raised a false alarm or missed a problem.
[Open an issue](https://github.com/Axeeh/geocheck/issues/new) with:

- the URL, or the smallest piece of HTML that shows the problem;
- the rule id, such as `thin-content`, and what you expected;
- the command you ran and the output of `geocheck --version`.

Leave out API keys, and anything in a report that is not yours to share.

## Set up

You need Node.js 20.19 or later and [pnpm](https://pnpm.io).

```bash
git clone https://github.com/Axeeh/geocheck
cd geocheck
pnpm install
pnpm dev https://example.com    # run the CLI from source
pnpm run serve                  # run the dashboard from source
```

Before you open a pull request:

```bash
pnpm run typecheck
pnpm test
pnpm run build
```

Tests use an in-memory site (`tests/helpers.ts`) and temporary local servers.
They need no Internet connection, API key or agent CLI. CI runs the same commands
on Node.js 20, 22 and 24.

## Find your way around

| Path | Contents |
|---|---|
| `src/audit.ts` | Runs an audit: fetches, reads, checks, scores |
| `src/checks.ts` | The rules, as pure functions from measured data to findings |
| `src/hreflang.ts` | Language annotations and rules for alternate versions |
| `src/score.ts`, `src/dual-score.ts` | Overall, SEO and GEO scores |
| `src/advice.ts` | The reason and the fix for each rule, in English and Italian |
| `src/report/` | Text, Markdown and HTML reports |
| `src/visibility/` | AI visibility: engines, matching, statistics, labels |
| `src/logs.ts`, `src/ai-agents.ts`, `src/ip-ranges.ts` | Server logs, AI crawlers, their published IP ranges, and referrers |
| `src/dashboard/`, `src/server.ts`, `web/` | The dashboard. `web/` is plain HTML, CSS and JavaScript with no build step |
| `src/cli.ts`, `src/commands.ts` | The command line |

To work on the dashboard without running audits, serve `web/` with any static
server and open it with `?mock=1`:

```bash
python -m http.server 5590 --directory web    # http://localhost:5590/?mock=1
```

## Guidelines

- **Report measurements.** A message says what was seen and where. If something
  could not be measured, say that. Never report it as missing.
- **Keep checks pure.** Network access lives in `src/fetch.ts`, `src/audit.ts` and
  `src/visibility/engines.ts`.
- **No runtime dependencies.** Node.js built-ins cover what geocheck needs.
- **Think beyond one language.** Names, text and domains can be in any script.
- **Test every fix and every rule.** Use made-up data and reserved domains such as
  `example.com` and `.example`. Tests never call a paid API.
- **Write plainly.** Short sentences, no em dashes.

### Adding a rule

1. Write the check in `src/checks.ts` with a stable id.
2. Add its weights to `RULE_IMPACT` in `src/dual-score.ts`.
3. Add the reason and the fix to `src/advice.ts`, in English and Italian. If you
   do not speak one of them, say so in the pull request and we will help.
4. Add a row to [docs/checks.md](docs/checks.md) and one to
   [docs/scores.md](docs/scores.md).
5. Add a test that triggers the rule and one that does not.

### Documentation

A new option goes in the command's help text and in [docs/cli.md](docs/cli.md), a
new export in [docs/library.md](docs/library.md). Add a line under `Unreleased` in
[CHANGELOG.md](CHANGELOG.md) for anything a user would notice.

## Releasing

For maintainers:

1. Set the new version in `package.json`, in the `version` default of
   `action.yml` and in the Action table of `docs/cli.md`. Move the `Unreleased`
   entries of `CHANGELOG.md` under it.
2. Merge to `main`, then tag the release:

   ```bash
   git tag -a vX.Y.Z -m "Release vX.Y.Z"
   git push origin vX.Y.Z
   ```

   `.github/workflows/publish.yml` checks, builds and publishes the package to npm
   with provenance.
3. Move the `v0` tag, which the GitHub Action uses, to the same commit.
