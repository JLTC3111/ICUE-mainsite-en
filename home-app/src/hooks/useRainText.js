import { useEffect } from 'react'

export function useRainText(textRef, text) {
  useEffect(() => {
    const el = textRef.current
    if (!el || !text) return undefined

    el.textContent = ''

    const reduceMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches

    if (reduceMotion) {
      el.textContent = text
      el.style.opacity = '1'
      el.style.visibility = 'visible'
      return undefined
    }

    // Letters move one by one, but they are grouped so that lines break where they do
    // in the finished text: at a space or after a hyphen, never inside a word.
    const spans = []
    for (const part of text.match(/\s+|[^\s-]*-+|[^\s-]+/g)) {
      if (!part.trim()) {
        el.append(part)
        continue
      }
      const word = document.createElement('span')
      word.style.display = 'inline-block'
      word.style.whiteSpace = 'nowrap'
      for (const char of part) {
        const span = document.createElement('span')
        span.textContent = char
        span.style.display = 'inline-block'
        span.style.opacity = '0'
        word.append(span)
        spans.push(span)
      }
      el.append(word)
    }

    const animations = spans.map((span, index) =>
      span.animate(
        [
          { transform: 'translate3d(-50vw, 0, 0)', opacity: 0 },
          { transform: 'translate3d(0, 0, 0)', opacity: 1 },
        ],
        {
          delay: index * 50,
          duration: 750,
          easing: 'cubic-bezier(0.34, 1.56, 0.64, 1)',
          fill: 'forwards',
        },
      ),
    )

    const settleId = window.setTimeout(() => {
      el.textContent = text
    }, Math.ceil(text.length * 50 + 1000))

    return () => {
      window.clearTimeout(settleId)
      animations.forEach((animation) => animation.cancel())
      el.textContent = text
    }
  }, [text, textRef])
}
