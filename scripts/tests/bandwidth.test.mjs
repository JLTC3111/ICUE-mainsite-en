import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { getBootstrapExternalRedirect } from '../../home-app/src/lib/bootstrapExternalRedirect.js'
import { sourceModule } from '../../shared/resilience/testHarness.js'
import { FILE_SERVER } from '../../shared/site-routes/fileServer.js'

const root = fileURLToPath(new URL('../../', import.meta.url))
const netlify = fs.readFileSync(path.join(root, 'netlify.toml'), 'utf8')

/** macOS ignores letter case in file names, but Netlify does not. */
function existsExactly(relative) {
  let folder = root
  return relative.split('/').filter(Boolean).every(part => {
    const found = fs.readdirSync(folder).includes(part)
    folder = path.join(folder, part)
    return found
  })
}

test('the redirect function skips only folders that it never redirects', () => {
  const excluded = JSON.parse(netlify.match(/excludedPath = (\[[\s\S]*?\])/)[1].replace(/,\s*\]/, ']'))
  assert(excluded.length > 10)
  for (const pattern of excluded) {
    const folder = pattern.match(/^(\/[\w]+)\/\*$/)?.[1]
    assert(folder, `${pattern} is not a whole folder`)
    for (const address of [folder + '/x', folder + '/a/b.html', folder + '/home.html']) {
      for (const search of ['', '?lang=vi', '?id=3']) assert.equal(getBootstrapExternalRedirect(address, search), null, address + search)
    }
  }
  for (const page of ['/', '/newsroom', '/recruitment/apply', '/legal/privacy', '/src/pages/card.html']) {
    assert(!excluded.some(pattern => page.startsWith(pattern.slice(0, -1))), page)
  }
})

test('icons and flags are cached, and no file gets two cache rules, because Netlify joins them', () => {
  const rules = [...netlify.matchAll(/for = "([^"]+)"\s+\[headers\.values\]\s+Cache-Control = "([^"]+)"/g)]
  const matching = address => rules.filter(([, pattern]) => pattern.endsWith('*') ? address.startsWith(pattern.slice(0, -1)) : address === pattern)
  for (const address of ['/logoIcons/favicon.png', '/flags/vn.svg']) {
    assert.match(matching(address)[0]?.[2] || '', /max-age=[1-9]/, address)
  }
  for (const address of ['/logoIcons/favicon.png', '/flags/vn.svg', '/assets/index.js', '/public/work/ourWork_img1.jpg', '/bgVideos/x.jpg', '/models/x.glb', '/index.html']) {
    assert.equal(matching(address).length, 1, address)
  }
})

test('every home card offers small copies of its photo', async () => {
  const photo = name => [`../../../public/recruitment/${name}?url`, { default: `/public/recruitment/${name}` }]
  const { buildHomeSections } = await sourceModule('home-app/src/data/homeContent.js', {
    imports: Object.fromEntries(['office', 'event', 'survey'].flatMap(name =>
      [photo(`${name}.jpg`), ...[480, 960].map(width => photo(`responsive/${name}-${width}.webp`))])),
  })
  const cards = buildHomeSections(key => key).flatMap(section => [...section.cards])
  assert.equal(cards.length, 12)
  for (const card of cards) {
    const copies = card.srcSet.split(', ').map(entry => entry.split(' '))
    assert.equal(copies.length, 2)
    assert.equal(copies[0][1], '480w')
    for (const [address, width] of copies) {
      assert(existsExactly(address), address)
      if (address === card.image) {
        assert(parseInt(width) >= 960, `${address} is the large copy`)
        continue
      }
      assert(address.endsWith(`-${width.slice(0, -1)}.webp`), address)
      assert(fs.statSync(path.join(root, address)).size < fs.statSync(path.join(root, card.image)).size, `${address} is not smaller than the original`)
    }
  }
})

const readRedirects = () => new Map(fs.readFileSync(path.join(root, '_redirects'), 'utf8').split('\n')
  .filter(line => line.startsWith('/')).map(line => line.split(/\s+/)).map(([from, to]) => [from, to]))

test('home clips come from the file server, in the small versions', () => {
  const redirects = readRedirects()
  for (const folder of ['/bgVideos', '/public/bgVideos']) {
    for (const clip of [1, 2, 3, 4]) {
      assert.equal(redirects.get(`${folder}/home_bg_${clip}.mp4`), `${FILE_SERVER}/bgVideos/home_bg_${clip}_720.mp4`)
      assert.equal(redirects.get(`${folder}/home_bg_${clip}_mobile.mp4`), `${FILE_SERVER}/en/bgVideos/home_bg_${clip}_mobile.mp4`)
    }
  }
})

test('the home page asks the file server itself for its clips, title video and song', () => {
  const named = new Set(readRedirects().values())
  for (const [file, count] of [
    ['home-app/src/lib/homeBackgroundVideo.js', 8],
    ['home-app/src/components/HeroVideoTitle.jsx', 1],
    ['shared/contact-sidebar/useAudioVisualizer.js', 1],
  ]) {
    const source = fs.readFileSync(path.join(root, file), 'utf8')
    const addresses = [...source.matchAll(/`\$\{FILE_SERVER\}([^`#]+)/g)].map(([, address]) => FILE_SERVER + address)
    assert.equal(addresses.length, count, file)
    for (const address of addresses) assert(named.has(address), `${address} is not in _redirects`)
  }
})

test('the tab icon and the logo in the menu are the same small file', () => {
  const icon = fs.readFileSync(path.join(root, 'home-app/index.html'), 'utf8').match(/rel="icon"[^>]*href="\/([^"]+)"/)[1]
  assert(existsExactly(`public/${icon}`), icon)
  assert(fs.statSync(path.join(root, 'public', icon)).size < 6000)
  assert(fs.readFileSync(path.join(root, 'shared/main-site-nav/MainSiteNav.jsx'), 'utf8').includes(`logoMarkSrc={\`\${isStandalone ? '/' : 'public/'}${icon}\`}`))
})
