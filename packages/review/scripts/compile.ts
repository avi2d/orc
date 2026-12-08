export {}

const [, , entry, outfile] = process.argv
if (entry === undefined || outfile === undefined || process.argv.length !== 4) {
  console.error("Usage: bun packages/review/scripts/compile.ts <entry.ts> <outfile>")
  process.exit(1)
}

await Bun.build({
  entrypoints: [entry],
  compile: { outfile, autoloadDotenv: false, autoloadBunfig: false },
  format: "esm"
})
