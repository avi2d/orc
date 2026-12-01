import { buildMods } from "./build-mods"

await buildMods(process.argv[2] ?? `${import.meta.dir}/../dist`)
