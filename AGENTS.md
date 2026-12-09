# Project agent memory

This repository holds the orc command and the orc-dash panels it ships beside, and README.md holds what a person reads. VISION.md holds the product direction each change is judged against.

## Checks

- Before a change is done, a worker leaves build, lint, typecheck and tests to validation. CI runs the tests the change reaches and [Contribute](docs/contribute.md) lists the full `bun run test`.
- `bun run lint` needs the private secrets pack, as [Contribute](docs/contribute.md) says, and fails on a machine without it.
- A panel package imports another package only through `packages/schema` and `packages/ui`, except that `packages/run/src/entities/review-adapter/` can reach `packages/review` through its public entry. The review package never imports run. `dependency-cruiser.config.ts` holds this border.
- A layered package keeps its source in the layer folders `app`, `widgets`, `features`, `entities` and `shared`, beside one entry file. A layer imports only the layers below it, and a slice is entered through its `index.ts`, as `dependency-cruiser.config.ts` holds.
- Tests sit by level under `tests/unit`, `tests/e2e` and `tests/live`.

## Docs

- `packages/run/README.md` ships in the npm package, so it links `docs/run/` by its GitHub URL, never by a relative path.
- Each page under `docs/` declares its `kind` in front matter, as the templates in `node_modules/@avi2dg/checks/dist/templates/` hold.
- `CHANGELOG.md` is the one changelog, and `bun run build` copies it into the run package.
