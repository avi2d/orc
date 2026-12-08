import { Schema } from "effect"

const repository = /^https:\/\/([a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)\/([a-z0-9-]+)\/((?!(?:[.]{1,2}|[.]git)(?:[.]git)?$)[a-z0-9._-]+?)(?:[.]git)?$/i
const itemPath = /^(https:\/\/.+)\/(pull|issues)\/([1-9]\d*)$/

export const RepositoryUrl = Schema.String.check(Schema.isPattern(repository))

export interface RepositoryAddress {
  readonly host: string
  readonly owner: string
  readonly repo: string
}

export const repositoryAt = (url: string): RepositoryAddress | undefined => {
  const match = repository.exec(url)
  if (match === null) {
    return undefined
  }
  const [, host, owner, repo] = match
  return { host: host.toLowerCase(), owner: owner.toLowerCase(), repo: repo.toLowerCase() }
}

export const itemAt = (url: string): (RepositoryAddress & { readonly path: string, readonly number: number }) | undefined => {
  const match = itemPath.exec(url)
  if (match === null) {
    return undefined
  }
  const [, address, path, rawNumber] = match
  const repo = repositoryAt(address)
  const number = Number(rawNumber)
  return repo === undefined || !Number.isInteger(number) || number > 2_147_483_647
    ? undefined
    : { ...repo, path, number }
}
