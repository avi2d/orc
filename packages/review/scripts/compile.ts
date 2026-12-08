export {}

const [, , entry, outfile] = process.argv

await Bun.build({
  entrypoints: [entry],
  compile: { outfile, autoloadDotenv: false, autoloadBunfig: false },
  format: "esm"
})
