import type { Database } from "bun:sqlite"
import { Schema } from "effect"

const taskNumber = Schema.decodeUnknownSync(
  Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER))
)

const nextTaskNumber = (db: Database, project: string): number =>
  db.query<{ next_number: number }, [string]>("SELECT next_number FROM task_numbers WHERE project = ?").get(project)?.next_number ?? 1

const advanceTaskNumber = (db: Database, project: string, next: number): void => {
  db.query(`
    INSERT INTO task_numbers (project, next_number) VALUES (?, ?)
    ON CONFLICT (project) DO UPDATE SET next_number = max(task_numbers.next_number, excluded.next_number)
  `).run(project, taskNumber(next))
}

export const taskNumberRecords = (db: Database) => ({
  nextTaskNumber: (project: string): number => nextTaskNumber(db, project)
})

export const taskNumberWrites = (db: Database, requireTransaction: () => void) => ({
  advanceTaskNumber: (project: string, next: number): void => {
    requireTransaction()
    advanceTaskNumber(db, project, next)
  },
  allocateTaskNumber: (project: string): number => {
    requireTransaction()
    const next = nextTaskNumber(db, project)
    advanceTaskNumber(db, project, next + 1)
    return next
  }
})
