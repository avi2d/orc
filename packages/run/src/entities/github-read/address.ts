import { Schema } from "effect"

const repository = /^https:\/\/([a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)\/([a-z0-9-]+)\/((?!(?:[.]{1,2}|[.]git)(?:[.]git)?$)[a-z0-9._-]+?)(?:[.]git)?$/i
const itemPath = /^(https:\/\/.+)\/(pull|issues)\/([1-9]\d*)$/

export const RepositoryUrl = Schema.String.check(Schema.isPattern(repository))

export const repositoryAt = (url: string) => {
  const [, host, owner, repo] = repository.exec(url) ?? []
  return host === undefined || owner === undefined || repo === undefined
    ? undefined
    : { host: host.toLowerCase(), owner: owner.toLowerCase(), repo: repo.toLowerCase() }
}

export const itemAt = (url: string) => {
  const [, address, path, rawNumber] = itemPath.exec(url) ?? []
  const repo = address === undefined ? undefined : repositoryAt(address)
  const number = Number(rawNumber)
  return repo === undefined || !Number.isInteger(number) || number > 2_147_483_647
    ? undefined
    : { ...repo, path, number }
}
