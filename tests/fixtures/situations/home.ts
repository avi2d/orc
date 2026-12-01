import { mkdtemp, mkdir, realpath, rm } from "node:fs/promises"
import { homedir, tmpdir, userInfo } from "node:os"
import { join, relative, resolve } from "node:path"

const includesPath = (parent: string, child: string): boolean => {
  const difference = relative(parent, child)
  return difference === "" || (!difference.startsWith("../") && difference !== "..")
}

export const withFixtureHome = async <A>(use: (home: string) => Promise<A>): Promise<A> => {
  const parent = await realpath(tmpdir())
  const login = await realpath(userInfo().homedir)
  const inherited = [
    homedir(), process.env["HERDR_APP_HOME"], process.env["ORC_HOME"],
    process.env["XDG_CONFIG_HOME"], process.env["XDG_STATE_HOME"],
    process.env["XDG_DATA_HOME"], process.env["XDG_CACHE_HOME"], process.env["XDG_RUNTIME_DIR"]
  ].flatMap((path) => path ? [resolve(path)] : [])
  const protectedPaths = [login, ...inherited, ...await Promise.all(inherited.map((path) => realpath(path).catch(() => path)))]
  const home = await mkdtemp(join(parent, "orc-fixture-"))
  try {
    if (protectedPaths.some((path) => includesPath(path, home) || includesPath(home, path))) {
      throw new Error("Fixture home overlaps the login or live App home.")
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
