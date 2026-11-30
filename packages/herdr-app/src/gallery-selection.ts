import { type ConversationSpecimen, type GalleryRow, type GalleryStory, type NovaSpecimen, galleryStories } from "./gallery-stories"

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

type OrcComponent = Exclude<GalleryStory["component"], "conversation">

const sharedPages = {
  button: "button",
  select: "selectTrigger",
  input: "field",
  field: "labeled-field",
  "input-group": "fieldWithButton",
  tabs: "tab",
  "radio-group": "radio",
  kbd: "kbd",
  card: "card",
  alert: "alert"
} as const satisfies Partial<Record<NovaSpecimen | ConversationSpecimen, OrcComponent | "labeled-field">>

const hasSharedPage = (specimen: NovaSpecimen | ConversationSpecimen): specimen is keyof typeof sharedPages =>
  Object.hasOwn(sharedPages, specimen)

type Component = OrcComponent | "labeled-field" | Exclude<NovaSpecimen | ConversationSpecimen, keyof typeof sharedPages>

const pageOf = (story: GalleryStory): Component => {
  if (story.component !== "conversation") return story.component
  return hasSharedPage(story.specimen) ? sharedPages[story.specimen] : story.specimen
}

const componentLabels = {
  button: "Buttons",
  field: "Inputs",
  "labeled-field": "Field with label",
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
  threadDecided: "Thread decisions",
  "button-group": "Button group",
  separator: "Separator",
  badge: "Badge",
  avatar: "Avatar",
  progress: "Progress",
  label: "Label",
  textarea: "Text area",
  empty: "Empty state",
  item: "Item",
  table: "Table",
  attachment: "Attachment",
  typography: "Typography",
  spinner: "Spinner",
  "scroll-area": "Scroll area",
  resizable: "Resizable panels",
  sidebar: "Sidebar",
  popover: "Popover",
  tooltip: "Tooltip",
  "dropdown-menu": "Dropdown menu",
  "alert-dialog": "Alert dialog",
  sheet: "Sheet",
  drawer: "Drawer",
  trace: "Trace",
  questionnaire: "Questionnaire",
  message: "Message",
  codeBlock: "Code block",
  collapsible: "Collapsible"
} as const satisfies Record<Component, string>

export interface GalleryComponent {
  readonly component: Component
  readonly label: string
  readonly stories: ReadonlyArray<GalleryStory>
}

const splitIntoComponents = (): ReadonlyArray<GalleryComponent> => {
  const groups = new Map<Component, Array<GalleryStory>>()
  for (const story of galleryStories) {
    const component = pageOf(story)
    const group = groups.get(component)
    if (group === undefined) groups.set(component, [story])
    else group.push(story)
  }
  return Array.from(groups, ([component, stories]) => ({ component, label: componentLabels[component], stories }))
}

export const galleryComponents = splitIntoComponents()

export const findGalleryComponents = (query: string): ReadonlyArray<GalleryComponent> => {
  const matches = new Set(findGalleryStories(query).map(pageOf))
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
