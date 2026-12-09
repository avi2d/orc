import { Schema } from "effect"
import { decoder, type Executor } from "./database"

const countSlots = decoder(Schema.Struct({ used: Schema.Int, home: Schema.Int }))

export const hasSlot = ({ db, machine }: Executor, homeId: string): boolean => {
  if (!Object.hasOwn(machine.homes, homeId)) return false
  const active = countSlots(db.query(`
    SELECT COUNT(*) AS used, COUNT(CASE WHEN home_id = ? THEN 1 END) AS home
    FROM (
      SELECT home_id FROM attempts WHERE outcome IS NULL
      UNION ALL
      SELECT home_id FROM review_receipts WHERE running = 1
    )
  `).get(homeId))
  return active.used < machine.slots && active.home < machine.homes[homeId].slots
}
