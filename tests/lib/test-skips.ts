type Environment = "ci" | "local"
type Platform = "darwin" | "linux" | "win32"

export function skipReason(_reason: string, label: string, _when?: Environment, _platform?: Platform): string {
  return label
}
