import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

const scripts = fileURLToPath(new URL("../../../packages/review/scripts/", import.meta.url))

export const start = (argv: Array<string>, cwd: string, env: NodeJS.ProcessEnv): Bun.SyncSubprocess<"pipe", "pipe"> =>
  Bun.spawnSync(argv, { cwd, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" })

interface ReviewProbe {
  readonly binary: string
  readonly bin: string
  readonly copy: string
  readonly scratch: string
  readonly pi: string
  readonly rg: string
  readonly fd: string
}

export const searchToolStub = (banner: string): string => "#!/bin/sh\nprintf '%s\\n' '" + banner + "'\n"

export const withReviewProbe = async (
  tempRoot: string,
  piScript: string,
  seed: string,
  exercise: (probe: ReviewProbe) => Promise<void>
): Promise<void> => {
  const root = await mkdtemp(join(tempRoot, "orc-review-compiled-"))
  try {
    const copy = join(root, "copy")
    const scratch = join(root, "scratch")
    const bin = join(root, "bin")
    await Promise.all([mkdir(copy), mkdir(scratch), mkdir(bin)])
    const pi = join(bin, "pi")
    const rg = join(bin, "rg")
    const fd = join(bin, "fd")
    const binary = join(bin, "review-probe")
    await Promise.all([
      writeFile(pi, piScript, { mode: 0o700 }),
      writeFile(rg, searchToolStub("ripgrep 14.1.0"), { mode: 0o700 }),
      writeFile(fd, searchToolStub("fd 10.2.0"), { mode: 0o700 }),
      writeFile(join(copy, "seed.txt"), seed)
    ])
    const build = start([process.execPath, join(scripts, "compile.ts"), join(scripts, "fixtures/scripted-launch.ts"), binary], root, Bun.env)
    if (build.exitCode !== 0) {
      throw new Error(build.stderr.toString())
    }
    await exercise({ binary, bin, copy, scratch, pi, rg, fd })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}
