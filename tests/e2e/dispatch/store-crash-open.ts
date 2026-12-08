import type { DispatchStore } from "../../../packages/run/src/entities/dispatch-store/index"
import { openStore } from "../../unit/dispatch/store-fixture"

export const openCrashStore = async (): Promise<{ store: DispatchStore; checkpoint: "before" | "after" }> => {
  const home = process.argv.at(2)
  const checkpoint = process.argv.at(3)
  if (home === undefined || (checkpoint !== "before" && checkpoint !== "after")) {
    throw new Error("Expected home and a before or after commit checkpoint")
  }
  return { store: await openStore(home), checkpoint }
}
