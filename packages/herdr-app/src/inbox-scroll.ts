import type { InboxItem } from "./inbox"
import { MeasuredRows } from "./measured-rows"

export const inboxPadding = 16
export const inboxGap = 12

export class InboxScroll extends MeasuredRows<InboxItem> {
  constructor() {
    super(inboxPadding, inboxGap, (item) => item.key)
  }
}
