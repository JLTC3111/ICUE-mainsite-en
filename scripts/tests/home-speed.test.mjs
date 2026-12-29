import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { React, act, create, platform, silenceRenderer, sourceModule, unmount } from '../../shared/resilience/testHarness.js'

const { JSDOM } = createRequire(import.meta.url)('jsdom')

/** The browser runs these callbacks when it has nothing else to do. */
function idleQueue() {
  const waiting = new Map()
  let id = 0
  return {
    waiting,
    requestIdleCallback(callback) { waiting.set(++id, callback); return id },
    cancelIdleCallback(handle) { waiting.delete(handle) },
    run() { for (const [handle, callback] of [...waiting]) { waiting.delete(handle); callback() } },
  }
}

test('the sentence under the heading breaks only between words and ends as plain text', async () => {
  const { window } = new JSDOM('<p></p>')
  const paragraph = window.document.querySelector('p')
  const text = 'Real-world solutions that move society forward.'
  let settle
  window.matchMedia = () => ({ matches: false })
  window.setTimeout = callback => { settle = callback; return 1 }
  window.Element.prototype.animate = () => ({ cancel() {} })
  const { useRainText } = await sourceModule('home-app/src/hooks/useRainText.js', { globals: { window, document: window.document } })
  const Sentence = () => { const ref = React.useRef(null); useRainText(ref, text); return React.createElement('p', { ref }) }
  let renderer
  await act(async () => { renderer = create(React.createElement(Sentence), { createNodeMock: () => paragraph }) })

  const words = [...paragraph.children]
  assert.deepEqual(words.map(word => word.textContent), ['Real-', 'world', 'solutions', 'that', 'move', 'society', 'forward.'])
  assert(words.every(word => word.style.whiteSpace === 'nowrap'))
  assert.equal(paragraph.textContent, text, 'Ordinary spaces stay between the words, so lines can break there')
  settle()
  assert.equal(paragraph.innerHTML, text)
  await unmount(renderer)
})

test('a change of network speed keeps the clip that is playing', async () => {
  let starts = 0, allowed = true
  const connection = new EventTarget(), motion = new EventTarget()
  const window = Object.assign(new EventTarget(), { matchMedia: () => motion })
  const manager = { init() { starts++ }, destroy() {}, bindToggleUI() {}, isEnabled: () => allowed, canToggleVideos: () => allowed }
  const { useHomeBackgroundVideo } = await sourceModule('home-app/src/hooks/useHomeBackgroundVideo.js', {
    globals: { window, navigator: { connection }, CustomEvent },
    imports: { '../lib/homeBackgroundVideo': { default: manager } },
  })
  const Page = () => { useHomeBackgroundVideo(); return null }
  let renderer
  await act(async () => { renderer = create(React.createElement(Page)) })
  assert.equal(starts, 1)
  for (let i = 0; i < 3; i++) connection.dispatchEvent(new Event('change'))
  assert.equal(starts, 1)
  allowed = false
  connection.dispatchEvent(new Event('change'))
  assert.equal(starts, 2, 'Data saver stops the clips')
  allowed = true
  motion.dispatchEvent(new Event('change'))
  assert.equal(starts, 3, 'Clips return when motion is allowed again')
  await unmount(renderer)
})

test('the menu icon is prepared small, and its cross waits for a quiet moment or the first opening', async t => {
  silenceRenderer(t)
  const drawn = [], idle = idleQueue()
  const { default: MenuIcon } = await sourceModule('shared/main-site-nav/MetallicMenuIcon.jsx', {
    globals: { window: { matchMedia: () => Object.assign(new EventTarget(), { matches: false }), ...idle } },
    imports: {
      './useMetallicMenuPalette.js': { default: () => ({ surfaceRef: null, surface: 'dark', paintProps: {} }) },
      '@icue/ui/MetallicPaint/MetallicPaint': { default: () => null },
      '../browser/visualEffectsPolicy.js': { shouldAvoidCanvasEffects: () => false },
      './renderMenuIconImage': { renderMenuIconImage: (cross, size) => { drawn.push([cross, size]); return `picture-${cross}` } },
    },
  })
  const mount = async props => { let renderer; await act(async () => { renderer = create(React.createElement(MenuIcon, props)) }); return renderer }

  const quiet = await mount({ isOpen: false })
  assert.equal(drawn.length, 1)
  assert.equal(drawn[0][0], false)
  assert(drawn[0][1] <= 256, 'The time to prepare the picture grows with its area')
  await act(async () => idle.run())
  assert.deepEqual(drawn.map(([cross]) => cross), [false, true])
  await unmount(quiet)

  drawn.length = 0
  const hurried = await mount({ isOpen: false })
  await act(async () => hurried.update(React.createElement(MenuIcon, { isOpen: true })))
  assert.deepEqual(drawn.map(([cross]) => cross), [false, true], 'Opening the menu early does not wait')
  assert.equal(idle.waiting.size, 0)
  await unmount(hurried)
})

test('the chat downloads after the page, or at once for a link to the saved conversations', async t => {
  silenceRenderer(t)
  for (const [search, atOnce] of [['', false], ['?lang=en', false], ['?account=chat', true]]) {
    let downloads = 0
    const f = platform(), idle = idleQueue()
    Object.assign(f.window, idle)
    f.window.location.search = search
    const { default: DeferredSiteChatbot } = await sourceModule('home-app/src/components/DeferredSiteChatbot.jsx', {
      globals: f,
      dynamicImport: () => { downloads++; return import('data:text/javascript,export default function Chat(){return "chat"}') },
    })
    let renderer
    await act(async () => { renderer = create(React.createElement(DeferredSiteChatbot, { i18n: {} })) })
    assert.equal(downloads, atOnce ? 1 : 0, search)
    await act(async () => { idle.run(); await new Promise(resolve => setTimeout(resolve, 20)) })
    assert.equal(downloads, 1, search)
    assert.equal(renderer.toJSON(), 'chat', search)
    await unmount(renderer)
  }
})
