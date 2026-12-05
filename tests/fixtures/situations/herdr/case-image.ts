import type { Observation } from "./case-result"

export type Bounds = Observation["bounds"]

const cropForOcr = `
import sys
from PIL import Image, ImageOps, ImageStat

image = Image.open(sys.argv[1])
if image.size != (1400, 900):
    sys.exit("The native case needs a 1400 by 900 frame.")
image = ImageOps.autocontrast(image.convert("L").crop(tuple(map(int, sys.argv[2:]))))
if ImageStat.Stat(image).median[0] < 128:
    image = ImageOps.invert(image)
image = image.resize((image.width * 3, image.height * 3), Image.BICUBIC)
ImageOps.expand(image, border=24, fill=255).save(sys.stdout.buffer, "PNG")
`


export const command = (args: readonly string[], stdin?: Uint8Array): Buffer => {
  const result = Bun.spawnSync(["timeout", "5s", ...args], { stdin, stdout: "pipe", stderr: "pipe" })
  if (result.exitCode !== 0) throw new Error(args[0] + " failed: " + result.stderr.toString().trim())
  return result.stdout
}

export const ocr = (path: string, bounds: Bounds, mode: "7" | "11", options?: { readonly format: "tsv"; readonly digitsOnly: boolean }): string => {
  const png = command(["python3", "-c", cropForOcr, path, ...bounds.map(String)])
  const config = options?.digitsOnly === true ? ["-c", "tessedit_char_whitelist=0123456789"] : []
  return command(["env", "OMP_THREAD_LIMIT=1", "tesseract", "stdin", "stdout", "--psm", mode, ...config,
    ...(options ? [options.format] : [])], png).toString()
}

const primaryFill = `
import sys
from PIL import Image

path, expected, *bounds = sys.argv[1:]
image = Image.open(path).convert("RGB").crop(tuple(map(int, bounds)))
level = int(expected)
matches = sum(all(abs(channel - level) < 4 for channel in pixel) for pixel in image.getdata())
print(matches)
`

export const hasPrimaryFill = (path: string, bounds: Bounds, theme: "graphite" | "paper"): boolean =>
  Number(command(["python3", "-c", primaryFill, path, theme === "graphite" ? "229" : "23", ...bounds.map(String)])) >= 24
