import { useEffect, useRef, useState } from 'react'

// With the phone keyboard open, the browser can push the exam header, and its
// timer, out of sight. Browsers report the keyboard in different ways, so look
// at the header itself: render this right after it.
export default function KeyboardTimer({ time, urgent = false }) {
  const anchor = useRef(null)
  const [top, setTop] = useState(null)

  useEffect(() => {
    const view = window.visualViewport
    const header = anchor.current?.previousElementSibling
    if (!view || !header || !window.matchMedia('(pointer: coarse)').matches) return
    const update = () => {
      const { bottom, height } = header.getBoundingClientRect()
      setTop(bottom - view.offsetTop < height / 2 ? Math.round(view.offsetTop) + 8 : null)
    }
    update()
    view.addEventListener('resize', update)
    view.addEventListener('scroll', update)
    window.addEventListener('scroll', update, { passive: true })
    return () => {
      view.removeEventListener('resize', update)
      view.removeEventListener('scroll', update)
      window.removeEventListener('scroll', update)
    }
  }, [])

  return (
    <div ref={anchor} aria-hidden="true">
      {top !== null && (
        <div data-keyboard-timer style={{ top }}
          className={`pointer-events-none fixed right-3 z-50 rounded-xl border bg-white/95 px-3 py-1 font-mono text-sm font-bold shadow ${
            urgent ? 'border-red-200 text-red-600' : 'border-gray-200 text-gray-800'}`}>
          ⏱ {time}
        </div>
      )}
    </div>
  )
}
