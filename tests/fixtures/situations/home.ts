import { mkdtemp, mkdir, realpath, rm } from "node:fs/promises"
import { homedir, tmpdir, userInfo } from "node:os"
import { join, relative, resolve } from "node:path"
import { orcHomeDir } from "../../../packages/run/src/entities/run-history/index"

type HostEnv = Readonly<Record<string, string | undefined>>

const includesPath = (parent: string, child: string): boolean => {
  const difference = relative(parent, child)
  return difference === "" || (!difference.startsWith("../") && difference !== "..")
}

const withRealpaths = async (paths: ReadonlyArray<string | undefined>): Promise<ReadonlyArray<string>> => {
  const given = paths.flatMap((path) => path ? [resolve(path)] : [])
  return [...given, ...await Promise.all(given.map((path) => realpath(path).catch(() => path)))]
}

const liveHomes = (host: HostEnv): ReadonlyArray<string> => [
  orcHomeDir(host["ORC_HOME"]),
  host["HERDR_APP_HOME"] || join(host["XDG_CONFIG_HOME"] || join(homedir(), ".config"), "herdr-app")
]

const homePrefix = "orc-fixture-"
const homeShape = (parent: string): string => join(parent, homePrefix + "XXXXXX")
const systemScratch = "/tmp"

const scratchParent = async (candidate: string, live: ReadonlyArray<string>): Promise<string> => {
  const parent = await realpath(candidate)
  if (live.some((path) => includesPath(path, parent))) {
    throw new Error(`The temp directory ${parent} lies inside the live Orc or App home. Set TMPDIR outside the live Orc and App homes.`)
  }
  return parent
}

export const withFixtureHome = async <A>(
  use: (home: string) => Promise<A>, host: HostEnv = process.env, fits: (home: string) => boolean = () => true
): Promise<A> => {
  const live = await withRealpaths(liveHomes(host))
  const inherited = await scratchParent(host["TMPDIR"] || tmpdir(), live)
  const parent = fits(homeShape(inherited)) ? inherited : await scratchParent(systemScratch, live)
  if (!fits(homeShape(parent))) {
    throw new Error(`Neither ${inherited} nor ${parent} is short enough for the fixture home. Set TMPDIR to a shorter scratch path.`)
  }
  const protectedPaths = await withRealpaths([
    userInfo().homedir, homedir(), ...live,
    host["XDG_CONFIG_HOME"], host["XDG_STATE_HOME"], host["XDG_DATA_HOME"], host["XDG_CACHE_HOME"], host["XDG_RUNTIME_DIR"]
  ])
  const home = await mkdtemp(join(parent, homePrefix))
  try {
    if (protectedPaths.some((path) => includesPath(home, path))) {
      throw new Error("Fixture home contains the login or live App home.")
    }
    for (const directory of ["bin", "tmp", ".config/herdr-app", ".local/share", ".local/state", ".cache", ".runtime"]) {
      await mkdir(join(home, directory), { recursive: true, mode: 0o700 })
    }
    return await use(home)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
}

export const fixtureEnv = (home: string): Record<string, string> => ({
  HOME: home,
  ORC_HOME: join(home, ".orc"),
  HERDR_APP_HOME: join(home, ".config/herdr-app"),
  XDG_CONFIG_HOME: join(home, ".config"),
  XDG_CACHE_HOME: join(home, ".cache"),
  XDG_DATA_HOME: join(home, ".local/share"),
  XDG_STATE_HOME: join(home, ".local/state"),
  XDG_RUNTIME_DIR: join(home, ".runtime"),
  XDG_CONFIG_DIRS: join(home, ".config"),
  XDG_DATA_DIRS: join(home, ".local/share"),
  TMPDIR: join(home, "tmp"),
  PATH: join(home, "bin"),
  TZ: "UTC",
  LANG: "en_US.UTF-8"
})
