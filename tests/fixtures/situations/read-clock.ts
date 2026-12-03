import { isSituationId, situations } from "./manifest"

const situation = Bun.env["ORC_FIXTURE_SITUATION"]
if (situation === undefined || !isSituationId(situation)) throw new Error("The fixture clock needs a situation.")
const millis = Date.parse(situations[situation].clock)

Date.now = () => millis
