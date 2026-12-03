---
kind: how-to
---
# Contribute
To run the same checks as CI, start at the repository root:

1. Select the [Bun](https://bun.com) version in `.bun-version` and check it with `bun --version`.
1. Run `bun install --frozen-lockfile` to install the checks from `bun.lock`.
1. Run `bun run build` to build the workspace.
1. Run `bun run lint` to lint it.
1. Run `bun run typecheck` to typecheck it.
1. Run `bun run test` to test it.

If lint asks for a different Bun version or reports [Effect](https://effect.website) scope drift after you switch branches, repeat the first two steps before editing workflows or `tsconfig.json`.
If lint reports a missing changelog, run `git cat-file -t HEAD:CHANGELOG.md` in the same checkout.
The result should be `blob` because the release commits the changelog.

The e2e tests start `orc` from the `packages/run/dist/bin.js` bundle, and `bun run test` builds it first through `bun run bundle`.
To run one e2e file with `bun test`, run `bun run bundle` first and again after each change to `packages/run/src`.

## Maintain the sandbox-live CI job

The `sandbox-live` CI job runs the nono sandbox tests and the `tests/live` tier with `ORC_NONO_E2E=1` set.
It sets `ORC_TOOLCHAIN_DIRS` to the folder of the Bun that the runner installs, so the sandbox tests grant it as [toolchain folders](run/toolchain-folders.md) say.
It installs the [nono](https://nono.sh) release `.deb` that the digest in `.github/nono.sha256` pins.
Change the nono version in the `extraTestJobs` setting of `checks.config.ts` and the digest together, then regenerate `.github/workflows/ci.yml` through the kit, never by hand.

## Run orc from a checkout

To work on orc, run the `orc` command from a checkout instead of the [npm](https://www.npmjs.com) package:

1. Run `git clone https://github.com/avi2d/orc.git` to clone the repository.
1. Run `cd orc && bun install --frozen-lockfile` to install the pinned dependencies.
1. Run `bun run build:launcher` to build the npm launcher.
1. Run `cd packages/run && bun link` to put the checkout's `orc` command on your PATH.
1. Run `orc --version` to check it.

A linked checkout updates through `orc update` once `update.command` names its update, as [Updating orc](run/updating-orc.md#update-a-linked-checkout) shows.

## Update the command reference

To update the command reference:

1. Run `bun run build` to regenerate `docs/reference/commands.md` from the help text.
1. Commit the regenerated page with the change that changed the help.
1. Run `bun run docs:build` to confirm the site still builds.

The reference page is generated.
Change the help in `packages/run/src/app` and never the page.
The same build regenerates the drawings under `docs/diagrams`.
Change `scripts/diagrams`, and never the drawings.

## Write a docs page

Start with the reader's task or question and give the answer first.
Keep one topic on a page, use short sections with descriptive headings, and move separate details to linked pages.
Keep facts and examples readers need, but remove repetition and vague or promotional language.
Read the rendered page as well as the source, and follow its links.
`bun run docs:check` requires at most 300 words between consecutive headings.
The section check does not scan decision records.
The section check cannot judge whether the prose is clear, so review the text as well.
Generated references and decision records keep the structure their content needs.

`bun run lint` also checks outside tool links.
The link check fails a page that names a tool from `scripts/outside-tools.json` and never links that tool's URL.
Link the tool at its first mention, and add a new outside tool to that file with its home page.

## Time the start of orc

To time how fast orc starts:

1. Run `bun run bench:start` to time `orc --help` and one heavy stand-in classification call from source.
1. Read the median and p90 of each call, printed after the [Bun](https://bun.com) version and the machine.

The script runs each call once to warm up and then 20 times.
`--runs N` sets the number of timed runs.
`--orc FILE` and `--standin FILE` time a built file in place of the source entry.
A file ending in `.ts` or `.js` runs under Bun, and any other file runs as an executable.

## Preview the docs site

To preview the docs site:

1. Run `bun run docs:dev` to serve the site locally.
1. Open the address the command prints.
1. Read the changed pages.

The base path is `/orc/`, set once in `docs/.vitepress/config.ts`.
For a preview served at the site root, run `DOCS_BASE=/ bun run docs:build`, then `DOCS_BASE=/ bun run docs:preview`.

The secrets gate in `bun run lint` fails a change that adds a term from a private list of host and person names.
The list is a JSON file in the format [checks-secrets](https://github.com/avi2d/checks/blob/main/docs/gates/checks-secrets.md#the-private-pack) reads, with keys such as `hosts` and `names`.
It lives outside orc, at `~/.config/checks/secrets-pack.json`, or wherever `CHECKS_SECRETS_PACK` points.
Lint fails on a machine with no list, so no change skips the gate.
In CI the `CHECKS_SECRETS_PACK` repository secret holds the list.

A panel package reaches another package only through the schema and ui packages, and `bun run lint` refuses any other import.
