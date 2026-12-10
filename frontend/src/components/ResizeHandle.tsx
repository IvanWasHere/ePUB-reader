import { useRef, useState } from 'react'

interface Props {
  /** Accessible name, e.g. "Resize library". */
  label: string
  /** Current width of the panel to the left of the handle, in px. */
  value: number
  min: number
  /** Largest width allowed right now (already limited by the window size). */
  max: number
  defaultValue: number
  /** Called while dragging (live) and once more with commit=true at the end. */
  onChange: (width: number, commit: boolean) => void
}

const KEY_STEP = 16

/**
 * A vertical separator on the right edge of a side panel. Drag it to resize the
 * panel, double-click to reset, or focus it and use ←/→ (Shift for larger steps).
 */
export function ResizeHandle({ label, value, min, max, defaultValue, onChange }: Props) {
  // Drag state lives in a ref: pointer events can arrive faster than React
  // re-renders, and a stale "dragging" flag would drop moves or the final save.
  const drag = useRef({ active: false, x: 0, width: 0, last: 0 })
  const [dragging, setDragging] = useState(false)
  const clamp = (w: number) => Math.round(Math.min(Math.max(w, min), Math.max(min, max)))

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { active: true, x: e.clientX, width: value, last: value }
    setDragging(true)
    document.body.classList.add('resizing')
  }
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d.active) return
    const w = clamp(d.width + e.clientX - d.x)
    if (w !== d.last) {
      d.last = w
      onChange(w, false)
    }
  }
  /** Ends the drag once (pointerup, pointercancel or lost capture) and saves. */
  const end = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d.active) return
    d.active = false
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    setDragging(false)
    document.body.classList.remove('resizing')
    onChange(d.last, true)
  }
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? KEY_STEP * 4 : KEY_STEP
    let w: number | null = null
    if (e.key === 'ArrowLeft') w = value - step
    else if (e.key === 'ArrowRight') w = value + step
    else if (e.key === 'Home') w = min
    else if (e.key === 'End') w = max
    else if (e.key === 'Enter') w = defaultValue
    if (w === null) return
    e.preventDefault()
    e.stopPropagation() // ←/→ would otherwise turn pages
    onChange(clamp(w), true)
  }

  return (
    <div
      className={`resize-handle${dragging ? ' dragging' : ''}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      title="Drag to resize · double-click to reset"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onDoubleClick={() => onChange(clamp(defaultValue), true)}
      onKeyDown={onKeyDown}
    />
  )
}
