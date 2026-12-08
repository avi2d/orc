import { closeTask, commit, ok, taskFor } from "../../unit/dispatch/store-fixture"
import { openCrashStore } from "./store-crash-open"

const { store, checkpoint } = await openCrashStore()
commit(store, (tx) => {
  ok(tx.updateTask(1, closeTask(taskFor(store.homeId))))
  if (checkpoint === "before") {
    console.log("written")
    process.kill(process.pid, "SIGKILL")
  }
})
console.log("committed")
process.kill(process.pid, "SIGKILL")
