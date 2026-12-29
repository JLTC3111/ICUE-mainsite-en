import { useEffect, useState } from 'react'
import { lazyWithRecovery } from '../../../shared/resilience/lazyWithRecovery.jsx'

const SiteChatbot = lazyWithRecovery(() => import('../../../shared/chatbot/SiteChatbot.jsx'), { optional: true })

/** The chat downloads once the page is drawn. A link to the saved conversations opens it at once. */
export default function DeferredSiteChatbot({ i18n }) {
  const [ready, setReady] = useState(() => new URLSearchParams(window.location.search).get('account') === 'chat')

  useEffect(() => {
    if (ready) return undefined
    const show = () => setReady(true)
    if (typeof window.requestIdleCallback === 'function') {
      const idleId = window.requestIdleCallback(show, { timeout: 2000 })
      return () => window.cancelIdleCallback(idleId)
    }
    const timerId = window.setTimeout(show, 200)
    return () => window.clearTimeout(timerId)
  }, [ready])

  return ready ? <SiteChatbot i18n={i18n} /> : null
}
