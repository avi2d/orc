import { join } from "node:path"

type Inspect = (args: ReadonlyArray<string>) => string

const lsof = "/usr/sbin/lsof"

const inspect: Inspect = (args) => {
  if (args[0] === lsof) return readOpenFiles(args.slice(1))
  const result = Bun.spawnSync([...args], { stdout: "pipe", stderr: "pipe" })
  if (result.exitCode !== 0) throw new Error("Could not read the fixture process tree.")
  return result.stdout.toString()
}

export const readOpenFiles: Inspect = (args) => {
  const result = Bun.spawnSync([lsof, "-nP", "-w", ...args], { stdout: "pipe", stderr: "pipe" })
  // lsof can return 1 with valid rows when one selected PID has exited.
  if (result.exitCode !== 0 && (result.exitCode !== 1 || result.stderr.length !== 0)) {
    throw new Error("Could not read the fixture Unix sockets with lsof.")
  }
  return result.stdout.toString()
}

const appTree = (root: number, processes: string): ReadonlySet<number> => {
  const parents = processes.trim().split("\n").map((line) => {
    const fields = line.trim().split(/\s+/)
    if (fields.length !== 2 || fields.some((field) => !/^\d+$/.test(field))) {
      throw new Error("Could not read the fixture process tree.")
    }
    return { pid: Number(fields[0]), parent: Number(fields[1]) }
  })
  const selected = new Set([root])
  let count = 0
  while (count !== selected.size) {
    count = selected.size
    for (const { pid, parent } of parents) if (selected.has(parent)) selected.add(pid)
  }
  return selected
}

interface Socket {
  readonly pid: number
  readonly address: string | undefined
  readonly name: string | undefined
}

const readSockets = (output: string): ReadonlyArray<Socket> => {
  const sockets: Socket[] = []
  let pid: number | undefined
  let fields: string[] = []
  const finish = () => {
    if (fields.length === 0) return
    const name = fields.find((field) => field.startsWith("n"))?.slice(1)
    if (pid === undefined) throw new Error("Could not read the fixture Unix sockets.")
    sockets.push({ pid, name, address: fields.find((field) => field.startsWith("d"))?.slice(1) })
    fields = []
  }
  for (const field of output.trim().split("\n")) {
    if (field.startsWith("p")) {
      finish()
      if (!/^p\d+$/.test(field)) throw new Error("Could not read the fixture socket owner.")
      pid = Number(field.slice(1))
    } else if (field.startsWith("f")) {
      finish()
      fields.push(field)
    } else if (field !== "") {
      fields.push(field)
    }
  }
  finish()
  return sockets
}

export const coreIsolated = (
  app: number, core: number, coreSocket: string,
  live: { readonly loginHome: string; readonly stateHome: string | undefined }, read: Inspect = inspect
): boolean => {
  const liveCores = [join(live.loginHome, ".local/state/herdr-core"), join(live.stateHome || join(live.loginHome, ".local/state"), "herdr-core")]
  const descendants = appTree(app, read(["/bin/ps", "-axo", "pid=,ppid="]))
  const sockets = readSockets(read([lsof, "-a", "-p", [...descendants, core].join(","), "-U", "-Fpfnd"]))
  const appSockets = sockets.filter((socket) => descendants.has(socket.pid))
  if (appSockets.some(({ name }) => liveCores.some((liveCore) => name === liveCore || name?.startsWith(liveCore + "/")))) {
    throw new Error("The fixture App may be attached to the live core.")
  }
  const privateSockets = sockets.filter((socket) => socket.pid === core)
  if (!privateSockets.some(({ name }) => name === coreSocket)) return false
  return appSockets.some((client) =>
    client.name === coreSocket || privateSockets.some((server) =>
      (server.address !== undefined && client.name === "->" + server.address) ||
      (client.address !== undefined && server.name === "->" + client.address)
    )
  )
}
