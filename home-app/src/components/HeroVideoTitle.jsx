import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useReducedMotion } from 'motion/react'
import { useHomeBackgroundVideoEnabled } from '../hooks/useHomeBackgroundVideoEnabled'
import { shouldAvoidCanvasEffects } from '../lib/gridScanPolicy'
import './HeroVideoTitle.css'
import { observeDecorativeVideo } from '../../../shared/resilience/decorativeVideo.js'
import { FILE_SERVER } from '../../../shared/site-routes/fileServer.js'

const HERO_TITLE_VIDEO_SRC = `${FILE_SERVER}/en/bgVideos/video-text-fifa2026.mp4`

function getWrappedLines(element) {
  const textNode = element.firstChild
  if (!textNode || textNode.nodeType !== Node.TEXT_NODE) {
    return [{ text: element.textContent ?? '', rect: element.getBoundingClientRect() }]
  }

  const text = textNode.textContent ?? ''
  const range = document.createRange()
  const lines = []
  let lineStart = 0
  let prevTop = null

  for (let index = 1; index <= text.length; index += 1) {
    range.setStart(textNode, lineStart)
    range.setEnd(textNode, index)
    const rects = range.getClientRects()
    const last = rects[rects.length - 1]
    if (!last) continue

    if (prevTop !== null && last.top > prevTop + 1) {
      range.setStart(textNode, lineStart)
      range.setEnd(textNode, index - 1)
      lines.push({ text: text.slice(lineStart, index - 1), rect: range.getBoundingClientRect() })
      lineStart = index - 1
    }

    prevTop = last.top
  }

  range.setStart(textNode, lineStart)
  range.setEnd(textNode, text.length)
  lines.push({ text: text.slice(lineStart), rect: range.getBoundingClientRect() })

  return lines
}

async function buildCanvasMaskFromElement(element) {
  const bounds = element.getBoundingClientRect()
  const width = Math.ceil(bounds.width)
  const height = Math.ceil(bounds.height)
  if (width < 1 || height < 1) return null

  const style = getComputedStyle(element)
  await document.fonts.ready
  if (style.font) {
    try {
      await document.fonts.load(style.font)
    } catch {
      // Font already loaded or unavailable — continue with fallback metrics.
    }
  }

  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const canvas = document.createElement('canvas')
  canvas.width = width * dpr
  canvas.height = height * dpr

  const ctx = canvas.getContext('2d')
  if (!ctx) return null

  ctx.scale(dpr, dpr)
  ctx.font = style.font
  ctx.fillStyle = '#ffffff'
  ctx.textBaseline = 'top'
  ctx.textAlign = 'center'

  const lines = getWrappedLines(element)
  for (const line of lines) {
    const x = line.rect.left - bounds.left + line.rect.width / 2
    const y = line.rect.top - bounds.top
    ctx.fillText(line.text, x, y)
  }

  return canvas.toDataURL('image/png')
}

export default function HeroVideoTitle({ text }) {
  const shellRef = useRef(null)
  const labelRef = useRef(null)
  const videoRef = useRef(null)
  const [maskUrl, setMaskUrl] = useState('')
  const [videoFailed, setVideoFailed] = useState(false)
  const prefersReducedMotion = useReducedMotion()
  const bgVideoEnabled = useHomeBackgroundVideoEnabled()
  // The video is the only visible part of the title, so without it the plain
  // text has to take over.
  const useTitleVideo = !videoFailed
    && !bgVideoEnabled
    && !prefersReducedMotion
    && !shouldAvoidCanvasEffects()

  useLayoutEffect(() => {
    if (!useTitleVideo) {
      setMaskUrl('')
      return undefined
    }

    const label = labelRef.current
    if (!label) return undefined

    let frame = 0
    let generation = 0
    let cancelled = false

    const updateMask = () => {
      const currentGeneration = ++generation
      window.cancelAnimationFrame(frame)
      frame = window.requestAnimationFrame(async () => {
        try {
          const nextMask = await buildCanvasMaskFromElement(label)
          if (!cancelled && currentGeneration === generation && nextMask) setMaskUrl(nextMask)
        } catch { /* Keep the readable text if the mask cannot be generated. */ }
      })
    }

    updateMask()

    const resizeObserver = new ResizeObserver(updateMask)
    resizeObserver.observe(label)

    const fonts = document.fonts
    fonts?.addEventListener?.('loadingdone', updateMask)

    window.addEventListener('resize', updateMask)

    return () => {
      cancelled = true
      window.cancelAnimationFrame(frame)
      resizeObserver.disconnect()
      fonts?.removeEventListener?.('loadingdone', updateMask)
      window.removeEventListener('resize', updateMask)
    }
  }, [text, useTitleVideo])

  useEffect(() => {
    if (!useTitleVideo || !shellRef.current || !videoRef.current) return undefined
    return observeDecorativeVideo(videoRef.current, {
      target: shellRef.current,
      threshold: 0.05,
    })
  }, [useTitleVideo])

  if (!useTitleVideo) {
    return (
      <h1
        className={`home-hero__title home-hero__title--static${
          bgVideoEnabled ? ' home-hero__title--shadowed' : ''
        }`}
      >
        {text}
      </h1>
    )
  }

  const maskStyle = maskUrl
    ? {
        WebkitMaskImage: `url("${maskUrl}")`,
        maskImage: `url("${maskUrl}")`,
        WebkitMaskSize: '100% 100%',
        maskSize: '100% 100%',
        WebkitMaskRepeat: 'no-repeat',
        maskRepeat: 'no-repeat',
        WebkitMaskPosition: 'center',
        maskPosition: 'center',
      }
    : undefined

  return (
    <h1 ref={shellRef} className="home-hero__title home-hero__title--video">
      <span ref={labelRef} className="home-hero__title-label" aria-hidden="true">
        {text}
      </span>
      <span className="home-hero__title-stack" aria-hidden="true">
        <span className="home-hero__title-fill" style={maskStyle}>
          <video ref={videoRef} muted loop playsInline preload="auto" aria-hidden="true">
            <source src={HERO_TITLE_VIDEO_SRC} type="video/mp4" onError={() => setVideoFailed(true)} />
          </video>
        </span>
      </span>
      <span className="home-hero__title-sr">{text}</span>
    </h1>
  )
}
