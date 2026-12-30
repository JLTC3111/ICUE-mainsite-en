import { useCallback, useEffect, useState } from 'react'
import { subscribeToPageResume } from '../resilience/pageResume.js'
import { FILE_SERVER } from '../site-routes/fileServer.js'

const AUDIO_SRC = `${FILE_SERVER}/en/music/mixkit-a-very-happy-christmas-897.mp3`

function getOrCreateAudio() {
  if (typeof window === 'undefined') return null
  if (!window.__icueBackgroundAudio) {
    const audio = new Audio(AUDIO_SRC)
    audio.preload = 'none'
    window.__icueBackgroundAudio = audio
  }
  return window.__icueBackgroundAudio
}

export function useAudioVisualizer() {
  const [isPlaying, setIsPlaying] = useState(false)
  const [isVisible, setIsVisible] = useState(true)

  useEffect(() => {
    const audio = getOrCreateAudio()
    if (!audio) return

    const syncPlayback = () => {
      setIsPlaying(!audio.paused && !audio.ended && audio.readyState >= 3)
    }
    const stopAnimation = () => setIsPlaying(false)
    const syncVisibility = () => setIsVisible(!document.hidden)
    const stopEvents = ['pause', 'ended', 'waiting', 'emptied', 'error']

    audio.addEventListener('playing', syncPlayback)
    stopEvents.forEach((event) => audio.addEventListener(event, stopAnimation))
    document.addEventListener('visibilitychange', syncVisibility)
    const unsubscribe = subscribeToPageResume(() => {
      // Resync an interrupted tab without restarting deliberately paused music.
      syncPlayback()
      syncVisibility()
    }, { minHiddenMs: 0 })
    syncPlayback()
    syncVisibility()

    return () => {
      unsubscribe()
      audio.removeEventListener('playing', syncPlayback)
      stopEvents.forEach((event) => audio.removeEventListener(event, stopAnimation))
      document.removeEventListener('visibilitychange', syncVisibility)
    }
  }, [])

  const toggle = useCallback(async () => {
    const audio = getOrCreateAudio()
    if (!audio) return

    // After a failed load the browser refuses every play() until the file is
    // loaded again. load() also pauses, so this same click starts the song.
    if (audio.error) audio.load()

    if (audio.paused) {
      await audio.play().catch(() => setIsPlaying(false))
    } else {
      audio.pause()
    }
  }, [])

  return { toggle, isPlaying, isAnimating: isPlaying && isVisible }
}
