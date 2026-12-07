import type { ChangedFile } from "./changes"

interface ChangeFolder {
  readonly kind: "folder"
  readonly name: string
  readonly path: string
  readonly children: ReadonlyArray<ChangeNode>
}

export type ChangeNode = ChangeFolder | { readonly kind: "file"; readonly name: string; readonly file: ChangedFile }

const compactNode = (node: ChangeNode): ChangeNode => {
  if (node.kind === "file") return node
  const child = node.children.length === 1 ? node.children[0] : undefined
  if (child?.kind === "folder") return compactNode({ ...child, name: `${node.name}/${child.name}` })
  return { ...node, children: node.children.map(compactNode) }
}

export const changesTree = (files: ReadonlyArray<ChangedFile>): ReadonlyArray<ChangeNode> => {
  const roots: ChangeNode[] = []
  const folders = new Map<string, ChangeNode[]>()
  for (const file of files) {
    const parts = file.path.split("/")
    const name = parts.pop() ?? file.path
    let path = ""
    let children = roots
    for (const part of parts) {
      path = path === "" ? part : `${path}/${part}`
      let entries = folders.get(path)
      if (entries === undefined) {
        entries = []
        folders.set(path, entries)
        children.push({ kind: "folder", name: part, path, children: entries })
      }
      children = entries
    }
    children.push({ kind: "file", name, file })
  }
  return roots.map(compactNode)
}
