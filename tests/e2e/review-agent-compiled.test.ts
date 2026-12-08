import { expect, test } from "bun:test"
import { exists, readdir, realpath, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { searchToolStub, start, withReviewProbe } from "./lib/review-agent-compiled"

const scriptedPi = `#!/bin/sh
set -eu
until [ "$1" = -- ]; do shift; done
shift
line=$(/bin/cat "\${1#@}")
[ "$line" = 'Read the fixture and return its text.' ]
command -v rg
command -v fd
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

test.skipIf(process.platform === "win32")("the compiled launch puts the named rg and fd on Pi's PATH, needs no Bun on PATH, and keeps Pi's text on a nonzero exit", () =>
  withReviewProbe(tmpdir(), scriptedPi, "fixture reply\n", async ({ binary, bin, copy, scratch, pi, rg, fd }) => {
    const nono = join(bin, "nono")
    await writeFile(nono, scriptedNono, { mode: 0o700 })
    const run = start([binary, copy, scratch, nono, pi, rg, fd], copy, { PATH: bin })
    expect(run.stderr.toString()).toBe("")
    expect(run.exitCode).toBe(0)
    const toolDir = await realpath(bin)
    expect(JSON.parse(run.stdout.toString())).toEqual({
      stdout: join(toolDir, "rg") + "\n" + join(toolDir, "fd") + "\nfixture reply\n",
      stderr: "",
      exitCode: 7
    })
    expect(await readdir(scratch)).toEqual([])
  }), 60_000)

test.skipIf(process.platform === "win32")("the compiled launch does not reject a working fdfind that reports its own name", () =>
  withReviewProbe(tmpdir(), "#!/bin/sh\nprintf 'fixture reply\\n'\n", "", async ({ binary, bin, copy, scratch, pi, rg }) => {
    const nono = join(bin, "nono")
    const fdfind = join(bin, "fdfind")
    await writeFile(nono, scriptedNono, { mode: 0o700 })
    await writeFile(fdfind, searchToolStub("fdfind 8.3.1"), { mode: 0o700 })
    const run = start([binary, copy, scratch, nono, pi, rg, fdfind], copy, { PATH: bin })
    expect(run.exitCode).toBe(0)
    expect(run.stderr.toString()).toBe("")
    expect(JSON.parse(run.stdout.toString())).toEqual({ stdout: "fixture reply\n", stderr: "", exitCode: 0 })
  }), 60_000)

test.skipIf(process.platform === "win32")("the compiled launch refuses to start Pi without search tools instead of running a reviewer that cannot grep or find", () =>
  withReviewProbe(tmpdir(), scriptedPi, "fixture reply\n", async ({ binary, bin, copy, scratch, pi, rg, fd }) => {
    const nono = join(bin, "nono")
    const launched = join(bin, "launched")
    await writeFile(nono, `#!/bin/sh\n: > ${launched}\nexit 0\n`, { mode: 0o700 })
    const missingRg = start([binary, copy, scratch, nono, pi, join(bin, "absent-rg"), fd], copy, { PATH: bin })
    expect(missingRg.exitCode).not.toBe(0)
    expect(missingRg.stdout.toString()).toBe("")
    expect(missingRg.stderr.toString()).toContain("without ripgrep")
    const misnamedFd = start([binary, copy, scratch, nono, pi, rg, rg], copy, { PATH: bin })
    expect(misnamedFd.exitCode).not.toBe(0)
    expect(misnamedFd.stdout.toString()).toBe("")
    expect(misnamedFd.stderr.toString()).toContain("needs fd named fd or fdfind")
    expect(await readdir(bin)).not.toContain("launched")
    expect(await readdir(scratch)).toEqual([])
  }), 60_000)

test.skipIf(process.platform === "win32")("the compiled launch refuses to start Pi when a search tool aborts under the sandbox instead of counting it as present", () =>
  withReviewProbe(tmpdir(), "#!/bin/sh\ntouch \"$(dirname \"$0\")/pi-ran\"\n", "fixture reply\n", async ({ binary, bin, copy, scratch, pi, rg, fd }) => {
    const nono = join(bin, "nono")
    await writeFile(nono, scriptedNono, { mode: 0o700 })
    await writeFile(rg, "#!/bin/sh\necho 'dyld: Library not loaded: libpcre2-8.0.dylib' >&2\nexit 134\n", { mode: 0o700 })
    const aborted = start([binary, copy, scratch, nono, pi, rg, fd], copy, { PATH: bin })
    expect(aborted.exitCode).not.toBe(0)
    expect(aborted.stdout.toString()).toBe("")
    expect(aborted.stderr.toString()).toContain("ripgrep at " + (await realpath(rg)) + " failed `--version` under the sandbox (exit 134")
    expect(aborted.stderr.toString()).toContain("libpcre2-8.0.dylib")
    expect(await exists(join(bin, "pi-ran"))).toBe(false)
    await writeFile(rg, searchToolStub("not ripgrep"), { mode: 0o700 })
    const wrongBanner = start([binary, copy, scratch, nono, pi, rg, fd], copy, { PATH: bin })
    expect(wrongBanner.exitCode).not.toBe(0)
    expect(wrongBanner.stderr.toString()).toContain("ripgrep at")
    expect(await exists(join(bin, "pi-ran"))).toBe(false)
    expect(await readdir(scratch)).toEqual([])
  }), 60_000)
