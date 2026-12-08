import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { copyFile, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { Schema } from "effect"
import runManifest from "../../packages/run/package.json" with { type: "json" }

const packageDir = new URL("../../packages/run/", import.meta.url).pathname
const repoRoot = new URL("../../", import.meta.url).pathname
const packableFiles = (pattern: string, cwd: string): Array<string> =>
  [...new Bun.Glob(pattern).scanSync({ cwd, onlyFiles: true, dot: false })]
    .filter((file) => !/(^|\/)(.*\.orig|npm-debug\.log)$/.test(file))
const PackReport = Schema.Tuple([Schema.Struct({
  filename: Schema.String,
  files: Schema.Array(Schema.Struct({ path: Schema.String }))
})])
const packedTarball = (): { readonly files: ReadonlyArray<string>; readonly tarball: string } => {
  const result = Bun.spawnSync(["npm", "pack", "--dry-run", "--json"], { cwd: packageDir, timeout: 60_000 })
  if (result.exitCode !== 0) {
    throw new Error("npm pack --dry-run failed: " + result.stdout.toString() + result.stderr.toString())
  }
  const [report] = Schema.decodeSync(Schema.fromJsonString(PackReport))(result.stdout.toString())
  return { files: report.files.map((file) => file.path), tarball: report.filename }
}
let packedFiles: ReadonlyArray<string> = [], packedTarballName = ""
beforeAll(() => {
  const result = Bun.spawnSync([process.execPath, "run", "build:pack"], { cwd: repoRoot })
  if (result.exitCode !== 0) {
    throw new Error("bun run build:pack failed: " + result.stdout.toString() + result.stderr.toString())
  }
  const packed = packedTarball()
  packedFiles = packed.files
  packedTarballName = packed.tarball
}, 120_000)

describe("the npm pack dry run", () => {
  test("the changelog and README are not dropped from the package", () => {
    expect(packedFiles).toContain("CHANGELOG.md")
    expect(packedFiles).toContain("README.md")
    expect(packedFiles).toContain("LICENSE")
  })

  test("source files are not dropped from the packed tree", () => {
    const sourceFiles = packableFiles("src/**/*", packageDir)
    expect(sourceFiles.length).toBeGreaterThan(0)
    expect(sourceFiles.filter((file) => !packedFiles.includes(file))).toEqual([])
  })

  test("declared package files are not dropped", () => {
    for (const entry of runManifest.files) {
      if (entry.endsWith("/")) {
        const files = packableFiles(entry + "**/*", packageDir)
        expect(files.length).toBeGreaterThan(0)
        expect(files.filter((file) => !packedFiles.includes(file))).toEqual([])
      } else {
        expect(packedFiles).toContain(entry)
      }
    }
  })

  test("herdr-app source-tree outputs are not dropped from the package", () => {
    const appRoot = join(repoRoot, "packages/herdr-app")
    const mods = packableFiles("mods/*/main.ts", appRoot)
    const assets = packableFiles("mods/*/{fonts,icons,references}/**/*", appRoot)
    const layouts = packableFiles("layouts/**/*", appRoot)
    expect(mods.length).toBeGreaterThan(0)
    expect(assets.length).toBeGreaterThan(0)
    expect(layouts.length).toBeGreaterThan(0)
    const expected = [
      "keys.json",
      ...mods.flatMap((file) => [file.replace(/main\.ts$/, "main.js"), file.replace(/main\.ts$/, "mod.json")]),
      ...assets,
      ...layouts
    ].map((file) => "dist/herdr-app/" + file)
    expect(expected.filter((file) => !packedFiles.includes(file))).toEqual([])
  })

  test("tests, fixtures and scratch files do not leak into the tarball", () => {
    const excluded = /(^|\/)(tests?|fixtures?|scratch)(\/|$)|\.(test|spec)\.[^/]+$/i
    expect(packedFiles.filter((file) => excluded.test(file))).toEqual([])
  })

  test("the tarball holds no files outside the manifest's declared roots", () => {
    const npmFiles = ["package.json", "LICENSE", "README.md"]
    const allowed = (file: string) => npmFiles.includes(file) || runManifest.files.some((entry) =>
      entry.endsWith("/") ? file.startsWith(entry) : file === entry
    )
    expect(packedFiles.filter((file) => !allowed(file))).toEqual([])
  })

  test("the tarball takes the scoped name instead of the taken orc name", () => {
    expect(packedTarballName).toBe(`avi2dg-orc-${runManifest.version}.tgz`)
  }, 60_000)

  test("the tarball holds the file the orc bin entry names", () => {
    expect(packedFiles).toContain(runManifest.bin.orc)
  }, 60_000)
})

describe("the run manifest", () => {
  test("names the repository in the form npm's trusted publish matches against the workflow's repository", () => {
    expect(runManifest.repository).toEqual({ type: "git", url: "git+https://github.com/avi2d/orc.git" })
  })
})

const spawnPassing = (command: ReadonlyArray<string>, cwd: string, env: Record<string, string | undefined> = Bun.env): string => {
  const result = Bun.spawnSync([...command], { cwd, env, stdin: "ignore", timeout: 60_000 })
  if (result.exitCode !== 0) {
    throw new Error(command.join(" ") + " failed: " + result.stdout.toString() + result.stderr.toString())
  }
  return result.stdout.toString()
}
const platformTargets = ["darwin-arm64", "linux-x64"] as const

const pack = (directory: string, output: string): string => {
  const [packed] = Schema.decodeSync(Schema.fromJsonString(PackReport))(
    spawnPassing(["npm", "pack", "--json", "--pack-destination", output], directory)
  )
  return packed.filename
}

const releaseFixture = async (dir: string) => {
  const version = runManifest.version
  const binary = "orc-" + version
  const compiled = join(dir, binary)
  spawnPassing([process.execPath, "run", "compile", compiled], repoRoot)
  const host = process.platform + "-" + process.arch
  const tarballs = await Promise.all(platformTargets.map(async (target) => {
    const [os, cpu] = target.split("-")
    const cwd = join(dir, target)
    const manifest = {
      name: "@avi2dg/orc-" + target,
      version,
      os: [os],
      cpu: [cpu],
      ...(os === "linux" ? { libc: ["glibc"] } : {}),
      files: [binary]
    }
    await mkdir(cwd)
    await writeFile(join(cwd, "package.json"), JSON.stringify(manifest))
    if (target === host) await copyFile(compiled, join(cwd, binary))
    else await writeFile(join(cwd, binary), "not a binary for this host")
    return { manifest, tarball: pack(cwd, dir) }
  }))
  const subquo = { name: "@avi2dg/subquo", version: runManifest.dependencies["@avi2dg/subquo"] }
  const subquoDir = join(dir, "subquo")
  await mkdir(subquoDir)
  await writeFile(join(subquoDir, "package.json"), JSON.stringify(subquo))
  const standIn = { manifest: subquo, tarball: pack(subquoDir, dir) }
  spawnPassing(["tar", "-xf", join(dir, pack(packageDir, dir))], dir)
  const main = join(dir, "package")
  const optionalDependencies = Object.fromEntries(tarballs.map(({ manifest }) => [manifest.name, version]))
  await writeFile(join(main, "package.json"), JSON.stringify({ ...runManifest, optionalDependencies }))
  return { mainTarball: join(main, pack(main, main)), tarballs: [...tarballs, standIn] }
}

describe("the npm release", () => {
  let dir = ""
  let prefix = ""
  let bin = ""
  let env: Record<string, string> = {}
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "orc-npm-release-"))
    const { mainTarball, tarballs } = await releaseFixture(dir)
    const registry = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        const url = new URL(request.url)
        const path = decodeURIComponent(url.pathname.slice(1))
        const asset = tarballs.find(({ tarball }) => tarball === path)
        if (asset !== undefined) return new Response(Bun.file(join(dir, asset.tarball)))
        const pkg = tarballs.find(({ manifest }) => manifest.name === path)
        if (pkg === undefined) return new Response("Not Found", { status: 404 })
        const version = pkg.manifest.version
        return Response.json({
          name: pkg.manifest.name,
          "dist-tags": { latest: version },
          versions: {
            [version]: { ...pkg.manifest, dist: { tarball: new URL(pkg.tarball, url).href } }
          }
        })
      }
    })
    prefix = join(dir, "prefix")
    const npmrc = join(dir, "npmrc")
    try {
      await writeFile(npmrc, `@avi2dg:registry=${registry.url.href}\n`)
      const install = Bun.spawn(["npm", "install", "-g", "--prefix", prefix,
        "--userconfig", npmrc, "--ignore-scripts", "--no-audit", "--no-fund", mainTarball], {
        cwd: dir, stdout: "pipe", stderr: "pipe"
      })
      const [stdout, stderr, status] = await Promise.all([new Response(install.stdout).text(), new Response(install.stderr).text(), install.exited])
      if (status !== 0) throw new Error("npm install -g failed: " + stdout + stderr)
    } finally {
      await registry.stop(true)
    }
    const node = Bun.which("node")
    if (node === null) throw new Error("npm consumer test needs Node")
    bin = join(dir, "bin")
    await mkdir(bin)
    await symlink(node, join(bin, "node"))
    env = { PATH: bin, HOME: dir }
  }, 180_000)
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  test("npm selects only the matching platform package and the installed orc runs without Bun", async () => {
    const scope = join(prefix, "lib/node_modules/@avi2dg")
    const nested = join(scope, "orc/node_modules/@avi2dg")
    for (const target of platformTargets) {
      const locations = [scope, nested].map((directory) => Bun.file(join(directory, "orc-" + target, "package.json")).exists())
      expect((await Promise.all(locations)).some(Boolean)).toBe(target === process.platform + "-" + process.arch)
    }
    const orc = join(prefix, "bin/orc")
    expect(spawnPassing([orc, "--version"], dir, env)).toBe("orc " + runManifest.version + "\n")
    const usage = Bun.spawnSync([orc, "not-a-command"], { cwd: dir, env })
    expect(usage.exitCode).toBe(1)
    expect(usage.stderr.toString()).toContain("not-a-command")
  }, 60_000)

  test("a persisted npm self-command names the npm bin link instead of the versioned Orc or Node binary", async () => {
    const addArgs = join(dir, "pueue-add-args")
    await writeFile(join(bin, "pueue"), [
      "#!/bin/sh",
      "case \"$1\" in",
      "  group) if [ \"$2\" = \"--json\" ]; then printf '{}'; fi ;;",
      "  status) printf '{\"tasks\":{},\"groups\":{}}' ;;",
      "  add) printf '%s\\n' \"$@\" > '" + addArgs + "'; echo 1 ;;",
      "  *) exit 2 ;;",
      "esac",
      ""
    ].join("\n"), { mode: 0o755 })
    const orcHome = join(dir, "orc-home")
    const orc = join(prefix, "bin/orc")
    spawnPassing([orc, "heavy", "watch"], dir, { ...env, ORC_HOME: orcHome, HEAVY_QUEUE_BYPASS: "npm release test" })
    const queued = (await readFile(addArgs, "utf8")).split("\n")
    const command = queued.slice(queued.indexOf("orc-heavy-watch") + 2, -1)
    expect(command).toEqual([orc, "heavy", "watch-once"])
    expect(await readFile(join(orcHome, "heavy/ci-only.bash"), "utf8")).toContain("'" + orc + "' '--orc-standin' 'orc-ci-only-path'")
  }, 60_000)

  test("npm shims run the real tool with its original Node settings instead of preloading them in the helper", async () => {
    const orcHome = join(dir, "shim-home")
    const orc = join(prefix, "bin/orc")
    const tool = "#!/bin/sh\nprintf '%s\\n' \"$NODE_OPTIONS\" \"$NODE_PATH\" \"$1\"\n"
    for (const name of ["tsc", "checks-test"]) await writeFile(join(bin, name), tool, { mode: 0o755 })
    const setup = { ...env, ORC_HOME: orcHome, HEAVY_QUEUE_BYPASS: "npm release test" }
    spawnPassing([orc, "heavy", "path"], dir, setup)
    const heavy = join(orcHome, "heavy/bin")
    const ciOnly = join(orcHome, "heavy/ci-only")
    const options = "--require " + join(dir, "missing.cjs")
    const nodePath = join(dir, "custom modules")
    const caller = { ...setup, PATH: [ciOnly, heavy, bin].join(":"), NODE_OPTIONS: options, NODE_PATH: nodePath }
    const expected = [options, nodePath, "--help", ""].join("\n")
    expect(spawnPassing([join(heavy, "tsc"), "--help"], dir, caller)).toBe(expected)
    expect(spawnPassing([join(ciOnly, "checks-test"), "--help"], dir, caller)).toBe(expected)
  }, 60_000)
})

describe("the packed tarball installed into an empty project without orc's lockfile", () => {
  let project = ""

  beforeAll(async () => {
    project = await mkdtemp(join(tmpdir(), "orc-clean-install-"))
    const report = spawnPassing(["npm", "pack", "--json", "--pack-destination", project], packageDir)
    const [packed] = Schema.decodeSync(Schema.fromJsonString(PackReport))(report)
    await writeFile(join(project, "package.json"), JSON.stringify({ name: "orc-clean-install", private: true }))
    spawnPassing([process.execPath, "add", join(project, packed.filename)], project)
  }, 180_000)
  afterAll(async () => {
    await rm(project, { recursive: true, force: true })
  })

  test("orc --help without a native binary prints usage instead of importing the unpublished workspace schema", async () => {
    expect(await Bun.file(join(project, "node_modules", "@avi2dg", "orc-schema", "package.json")).exists()).toBe(false)
    const path = dirname(process.execPath) + ":" + (Bun.env["PATH"] ?? "")
    const stdout = spawnPassing([join(project, "node_modules", ".bin", "orc"), "--help"], project, { PATH: path, HOME: project })
    expect(stdout).toContain("Usage: orc <command>")
  }, 90_000)
})
