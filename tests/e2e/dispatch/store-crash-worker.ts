import { closeTask, commit, ok, openStore, taskFor } from "../../unit/dispatch/store-fixture"

const home = process.argv.at(2)
const checkpoint = process.argv.at(3)
if (home === undefined || (checkpoint !== "before" && checkpoint !== "after")) {
  throw new Error("Expected home and a before or after commit checkpoint")
}
const store = await openStore(home)
commit(store, (tx) => {
  ok(tx.updateTask(1, closeTask(taskFor(store.homeId))))
  if (checkpoint === "before") {
    console.log("written")
    process.kill(process.pid, "SIGKILL")
  }
})
console.log("committed")
process.kill(process.pid, "SIGKILL")
