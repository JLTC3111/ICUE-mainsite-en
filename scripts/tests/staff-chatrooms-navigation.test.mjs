import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'
import { React, act, create, silenceRenderer, sourceModule, unmount } from '../../shared/resilience/testHarness.js'

const { JSDOM } = createRequire(import.meta.url)('jsdom')

test('English landing navigation keeps public Contact and gives verified staff a distinct Chatrooms link', async t => {
  silenceRenderer(t)
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://en.icue.vn/', pretendToBeVisual: true })
  const { window } = dom
  window.matchMedia = () => Object.assign(new EventTarget(), { matches: false })
  const listeners = new Set()
  const user = id => ({ id, email_confirmed_at: '2026-01-01T00:00:00Z' })
  let account = { user: null }, drawer, pill, renderer
  const { default: MainSiteNav } = await sourceModule('shared/main-site-nav/MainSiteNav.jsx', {
    globals: { window, document: window.document },
    imports: {
      '@icue/drawer-menu/DrawerMenuPanel.jsx': { default: props => { drawer = props; return null } },
      '../customer-account/account.js': {
        accountToken: async () => null,
        getAccountSnapshot: () => account,
        subscribeAccount: listener => { listeners.add(listener); return () => listeners.delete(listener) },
        connectAccount: async () => ({
          from: () => ({ select: () => ({ eq: (_, id) => ({
            abortSignal: () => ({ maybeSingle: async () => ({ data: { role: id === 'staff' ? 'manager' : 'customer' } }) }),
          }) }) }),
        }),
      },
    },
  })
  const PillHeaderComponent = props => { pill = props; return null }
  t.after(async () => { if (renderer) await unmount(renderer); window.close() })
  for (const lang of ['en', 'vi']) {
    await act(async () => {
      const nav = React.createElement(MainSiteNav, { variant: 'standalone', lang, usePillNav: true, PillHeaderComponent })
      if (renderer) renderer.update(nav)
      else renderer = create(nav)
    })
    for (const id of [null, 'staff', 'customer', null]) {
      await act(async () => {
        account = { user: id ? user(id) : null }
        listeners.forEach(listener => listener())
      })
      for (const links of [drawer.links, pill.items]) {
        assert.equal(links.find(link => link.page === 'Contact').href, `https://vi.icue.vn/contact?lang=${lang}`)
        const chatrooms = links.find(link => link.page === 'Chatrooms')
        if (id === 'staff') {
          assert.equal(chatrooms.href, `https://vi.icue.vn/newsroom/chatrooms?lang=${lang}`)
          assert.equal(chatrooms.label, lang === 'en' ? 'Chatrooms' : 'Phòng trò chuyện')
        } else assert.equal(chatrooms, undefined)
      }
    }
  }
})
