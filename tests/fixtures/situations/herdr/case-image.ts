import type { Observation } from "./case-result"

export type Bounds = Observation["bounds"]

const cropForOcr = `
import sys
from PIL import Image, ImageOps, ImageStat

image = Image.open(sys.argv[1])
if image.size != (1400, 900):
    sys.exit("The native case needs a 1400 by 900 frame.")
scale = int(sys.argv[2])
image = ImageOps.autocontrast(image.convert("L").crop(tuple(map(int, sys.argv[3:]))))
if ImageStat.Stat(image).median[0] < 128:
    image = ImageOps.invert(image)
image = image.resize((image.width * scale, image.height * scale), Image.BICUBIC)
ImageOps.expand(image, border=24, fill=255).save(sys.stdout.buffer, "PNG")
`


export const command = (args: readonly string[], stdin?: Uint8Array): Buffer => {
  const result = Bun.spawnSync(["timeout", "5s", ...args], { stdin, stdout: "pipe", stderr: "pipe" })
  if (result.exitCode !== 0) throw new Error(args[0] + " failed: " + result.stderr.toString().trim())
  return result.stdout
}

const recognize = (path: string, bounds: Bounds, scale: number, args: readonly string[]): string => {
  const png = command(["python3", "-c", cropForOcr, path, String(scale), ...bounds.map(String)])
  return command(["env", "OMP_THREAD_LIMIT=1", "tesseract", "stdin", "stdout", ...args], png).toString()
}

export const ocr = (path: string, bounds: Bounds, mode: "7" | "11", format?: "tsv"): string =>
  recognize(path, bounds, 3, ["--psm", mode, ...(format ? [format] : [])])

const primaryFill = `
import sys
from PIL import Image

path, expected, *bounds = sys.argv[1:]
image = Image.open(path).convert("RGB").crop(tuple(map(int, bounds)))
level = int(expected)
matches = sum(all(abs(channel - level) < 4 for channel in pixel) for pixel in image.getdata())
print(matches)
`

type Theme = "graphite" | "paper"

const primaryPixels = (path: string, bounds: Bounds, theme: Theme): number =>
  Number(command(["python3", "-c", primaryFill, path, theme === "graphite" ? "229" : "23", ...bounds.map(String)]))

export const hasPrimaryFill = (path: string, bounds: Bounds, theme: Theme): boolean =>
  primaryPixels(path, bounds, theme) >= 24

export const readCount = (path: string, bounds: Bounds): string =>
  recognize(path, bounds, 3, ["--psm", "7", "-c", "tessedit_char_whitelist=0123456789"]).trim()

export const readBadge = (path: string, bounds: Bounds, theme: Theme): string | null => {
  if (!hasPrimaryFill(path, bounds, theme)) return null
  const wide = primaryPixels(path, [1312, 33, 1314, 38], theme) >= 5
  const glyphs: Bounds = wide ? [1312, 31, 1324, 40] : [1317, 32, 1323, 39]
  const scale = wide && theme === "graphite" ? 5 : 8
  return recognize(path, glyphs, scale, ["--psm", "7", "-c", "tessedit_char_whitelist=0123456789+"]).trim()
}
