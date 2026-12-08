import { closeTask, openStore, taskFor } from "./store-fixture"

const [, , home, checkpoint] = process.argv
if (home === undefined || (checkpoint !== "before" && checkpoint !== "after")) {
  throw new Error("Expected home and a before or after commit checkpoint")
}
const store = await openStore(home)
store.transaction((tx) => {
  tx.updateTask(1, closeTask(taskFor(store.homeId)))
  if (checkpoint === "before") {
    console.log("written")
    process.kill(process.pid, "SIGKILL")
  }
})
console.log("committed")
process.kill(process.pid, "SIGKILL")
