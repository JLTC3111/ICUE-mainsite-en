// Makes the small WebP copies of the home page card photos, in a responsive/
// folder beside each original. Needs cwebp (brew install webp). Run after
// replacing or adding a photo: node home-app/scripts/optimize-home-photos.mjs
// The news photos already have theirs: news/articles/responsive/card_*.webp.
// A copy that is not smaller than the original is dropped. Then list the original
// itself in home-app/src/data/homeContent.js.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const publicDir = fileURLToPath(new URL('../../public/', import.meta.url))
const WIDTHS = [480, 960]
const PHOTOS = [
  'pastProjects/pp_1.jpg', 'pastProjects/pp_3.jpg', 'pastProjects/pp_5.jpg',
  'work/ourWork_img1.jpg', 'work/ourWork_img2.jpg', 'work/ourWork_img3.jpg',
  'recruitment/office.jpg', 'recruitment/event.jpg', 'recruitment/survey.jpg',
]

for (const photo of PHOTOS) {
  const { dir, name } = path.parse(path.join(publicDir, photo))
  const originalSize = fs.statSync(path.join(publicDir, photo)).size
  fs.mkdirSync(path.join(dir, 'responsive'), { recursive: true })
  for (const width of WIDTHS) {
    const small = path.join(dir, 'responsive', `${name}-${width}.webp`)
    execFileSync('cwebp', ['-quiet', '-q', '80', '-m', '6', '-resize', String(width), '0', path.join(dir, `${name}.jpg`), '-o', small])
    const { size } = fs.statSync(small)
    if (size >= originalSize) fs.rmSync(small)
    console.log(path.relative(publicDir, small), size >= originalSize ? `dropped, ${photo} is smaller` : size)
  }
}
