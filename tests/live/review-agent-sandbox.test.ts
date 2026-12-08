import { expect, test } from "bun:test"
import { exists, mkdir, readFile } from "node:fs/promises"
import { join } from "node:path"
import { nonoFixtureRoot } from "../lib/nono-home"
import { start, withReviewProbe } from "../e2e/lib/review-agent-compiled"

const writeProbe = `#!/bin/sh
set -eu
IFS= read -r seed < seed.txt
[ "$seed" = original ]
if (printf 'changed\\n' > seed.txt); then exit 8; fi
if (printf 'new\\n' > created.txt); then exit 9; fi
printf 'scripted reply\\n'
`

test.skipIf(Bun.env.ORC_NONO_E2E !== "1")("nono refuses both overwriting and creating files in a readable review copy", async () => {
  const nono = Bun.which("nono")
  if (nono === null) {
    throw new Error("The review sandbox check requires nono")
  }
  const root = nonoFixtureRoot()
  await mkdir(root, { recursive: true })
  await withReviewProbe(root, writeProbe, "original\n", async ({ binary, bin, copy, scratch, pi, rg, fd }) => {
    const run = start([binary, copy, scratch, nono, pi, rg, fd], copy, { PATH: bin })
    expect(run.stderr.toString()).toBe("")
    expect(run.exitCode).toBe(0)
    expect(JSON.parse(run.stdout.toString())).toMatchObject({ stdout: "scripted reply\n", exitCode: 0 })
    expect(await readFile(join(copy, "seed.txt"), "utf8")).toBe("original\n")
    expect(await exists(join(copy, "created.txt"))).toBe(false)
  })
}, 60_000)
