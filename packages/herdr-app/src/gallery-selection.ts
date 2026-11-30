import { type GalleryRow, type GalleryStory, galleryStories } from "./gallery-stories"

type GroupedStory = Extract<GalleryStory, { readonly component: "uniformRows" }>

type ShownGalleryRow =
  | Extract<GalleryRow, { readonly kind: "run" }>
  | Extract<GalleryRow, { readonly kind: "group" }> & { readonly count: number }

export const findGalleryStories = (query: string): ReadonlyArray<GalleryStory> => {
  const words = query.trim().toLowerCase().split(/\s+/).filter((word) => word !== "")
  return galleryStories.filter((story) => {
    const name = `${story.component} ${story.label} ${story.id}`.toLowerCase()
    return words.every((word) => name.includes(word))
  })
}

type Component = GalleryStory["component"]

const componentLabels = {
  conversation: "shadcn components",
  button: "Buttons",
  field: "Inputs",
  fieldWithButton: "Input with button",
  selectTrigger: "Project selector",
  card: "Cards",
  tab: "Tabs",
  kbd: "Key labels",
  radio: "Radio marks",
  statusDot: "Status dots",
  checkIcon: "Check icons",
  vendorLogo: "Vendor icons",
  alert: "Alerts",
  uniformRows: "Run list",
  linkedText: "Links",
  threadEntry: "Thread entries",
  threadDecided: "Thread decisions"
} as const satisfies Record<Component, string>

export interface GalleryComponent {
  readonly component: Component
  readonly label: string
  readonly stories: ReadonlyArray<GalleryStory>
}

const splitIntoComponents = (): ReadonlyArray<GalleryComponent> => {
  const groups = new Map<Component, Array<GalleryStory>>()
  for (const story of galleryStories) {
    const group = groups.get(story.component)
    if (group === undefined) groups.set(story.component, [story])
    else group.push(story)
  }
  return Array.from(groups, ([component, stories]) => ({ component, label: componentLabels[component], stories }))
}

export const galleryComponents = splitIntoComponents()

export const findGalleryComponents = (query: string): ReadonlyArray<GalleryComponent> => {
  const matches = new Set(findGalleryStories(query).map((story) => story.component))
  const name = query.trim().toLowerCase()
  return galleryComponents.filter((page) => matches.has(page.component) || page.label.toLowerCase().includes(name))
}

const runsUnder = (rows: ReadonlyArray<GalleryRow>, group: number): number => {
  const next = rows.findIndex((row, index) => index > group && row.kind === "group")
  return rows.slice(group + 1, next === -1 ? undefined : next).length
}

export const visibleGalleryRows = (story: GroupedStory, folded: ReadonlySet<string>): ReadonlyArray<ShownGalleryRow> => {
  let hideRuns = false
  return story.rows.flatMap((row, index): ReadonlyArray<ShownGalleryRow> => {
    if (row.kind === "group") {
      hideRuns = folded.has(row.key)
      return [{ ...row, count: runsUnder(story.rows, index) }]
    }
    return hideRuns ? [] : [row]
  })
}
