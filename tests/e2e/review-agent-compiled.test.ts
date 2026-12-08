import { expect, test } from "bun:test"
import { readdir, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { start, withReviewProbe } from "../lib/review-agent-compiled"

const scriptedPi = `#!/bin/sh
set -eu
until [ "$1" = -- ]; do shift; done
shift
line=$(/bin/cat "\${1#@}")
[ "$line" = 'Read the fixture and return its text.' ]
IFS= read -r line < seed.txt
printf '%s\\n' "$line"
exit 7
`

const scriptedNono = `#!/bin/sh
set -eu
[ "$1" = wrap ]
until [ "$1" = -- ]; do shift; done
shift
exec "$@"
`

test.skipIf(process.platform === "win32")("the compiled launch neither needs Bun on PATH nor drops Pi's text on a nonzero exit", () =>
  withReviewProbe(tmpdir(), scriptedPi, "fixture reply\n", async ({ binary, bin, copy, scratch, pi }) => {
    const nono = join(bin, "nono")
    await writeFile(nono, scriptedNono, { mode: 0o700 })
    const run = start([binary, copy, scratch, nono, pi], copy, { PATH: bin })
    expect(run.stderr.toString()).toBe("")
    expect(run.exitCode).toBe(0)
    expect(JSON.parse(run.stdout.toString())).toEqual({ stdout: "fixture reply\n", stderr: "", exitCode: 7 })
    expect(await readdir(scratch)).toEqual([])
  }), 60_000)
