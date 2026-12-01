import type { Context } from "gpui-kit"
import { ScrollHandle } from "gpui-base"

export class ReviewControls {
  readonly reviewScroll = ScrollHandle.new()
  readonly openFindings = new Set<string>()

  readonly flipFinding = (id: string, cx: Context): void => {
    if (!this.openFindings.delete(id)) this.openFindings.add(id)
    cx.notify()
  }

  clear(): void {
    this.openFindings.clear()
    this.reviewScroll.scroll_to_item(0)
  }
}
