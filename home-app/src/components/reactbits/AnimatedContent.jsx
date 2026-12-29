import { useLayoutEffect, useRef } from 'react'
import usePrefersReducedMotion from '../../../../shared/ui/usePrefersReducedMotion.js'
import './AnimatedContent.css'

/**
 * Content rises, tilts upright and sharpens the first time it scrolls into view.
 * It uses the browser's own animations, so there is no library to download.
 */
export default function AnimatedContent({
  children,
  distance = 100,
  duration = 800,
  blur = 0,
  tilt = 0,
  threshold = 0.1,
}) {
  const ref = useRef(null)
  const reduce = usePrefersReducedMotion()

  useLayoutEffect(() => {
    const el = ref.current
    if (!el || reduce || typeof el.animate !== 'function' || typeof IntersectionObserver !== 'function') return undefined

    const reveal = el.animate([
      {
        opacity: 0,
        filter: `blur(${blur}px)`,
        transform: `perspective(900px) translate3d(0, ${distance}px, 0) rotateX(${tilt}deg)`,
      },
      { opacity: 1, filter: 'blur(0px)', transform: 'perspective(900px) translate3d(0, 0, 0) rotateX(0deg)' },
    ], { duration, easing: 'cubic-bezier(0.165, 0.84, 0.44, 1)', fill: 'backwards' })
    reveal.pause()

    // Watch the parent, because the content itself starts lower than its place.
    const observer = new IntersectionObserver(([entry]) => {
      const passed = entry.boundingClientRect.top <= 0
      if (!entry.isIntersecting && !passed) return
      observer.disconnect()
      reveal.play()
    }, { rootMargin: `0px 0px -${threshold * 100}% 0px` })
    observer.observe(el.parentElement)

    return () => {
      observer.disconnect()
      reveal.cancel()
    }
  }, [reduce, distance, duration, blur, tilt, threshold])

  return <div ref={ref} className="animated-content">{children}</div>
}
