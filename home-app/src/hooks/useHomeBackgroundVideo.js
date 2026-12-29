import { useLayoutEffect } from 'react'
import HomeBackgroundVideoManager from '../lib/homeBackgroundVideo'

if (typeof window !== 'undefined' && !window.HomeBackgroundVideoManager) {
  window.HomeBackgroundVideoManager = HomeBackgroundVideoManager
}

export function useHomeBackgroundVideo() {
  useLayoutEffect(() => {
    window.HomeBackgroundVideoManager = HomeBackgroundVideoManager
    HomeBackgroundVideoManager.bindToggleUI()
    HomeBackgroundVideoManager.init()

    const notify = () => window.dispatchEvent(
      new CustomEvent('icue:homeVideoEnabled', {
        detail: { enabled: HomeBackgroundVideoManager.isEnabled() },
      }),
    )
    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
    const connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection
    let couldPlay = HomeBackgroundVideoManager.canToggleVideos()
    const updateContext = () => {
      // Phones report every change of signal. init() starts the next clip, so it
      // only runs when videos become allowed or stop being allowed.
      const canPlay = HomeBackgroundVideoManager.canToggleVideos()
      if (canPlay === couldPlay) return
      couldPlay = canPlay
      HomeBackgroundVideoManager.init()
      notify()
    }
    motionQuery.addEventListener('change', updateContext)
    connection?.addEventListener('change', updateContext)
    notify()

    return () => {
      motionQuery.removeEventListener('change', updateContext)
      connection?.removeEventListener('change', updateContext)
      HomeBackgroundVideoManager.destroy()
      delete window.HomeBackgroundVideoManager
    }
  }, [])
}
