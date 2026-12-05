export const settle = async <T extends { readonly passed: boolean }>(
  inspect: () => readonly [T, ...T[]], minimumMs = 0, withinMs = 6_000
): Promise<readonly [T, ...T[]]> => {
  const passAfter = Date.now() + minimumMs
  const deadline = passAfter + withinMs
  let observations = inspect()
  while ((observations.some(({ passed }) => !passed) || Date.now() < passAfter) && Date.now() < deadline) {
    await Bun.sleep(120)
    observations = inspect()
  }
  return observations
}
