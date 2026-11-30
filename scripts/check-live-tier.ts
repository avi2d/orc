const liveTests = new Bun.Glob("tests/live/**/*.test.{ts,tsx}")

if (liveTests.scanSync({ onlyFiles: true }).next().done) {
  console.error("The live tier has no test files under tests/live.")
  process.exit(1)
}
