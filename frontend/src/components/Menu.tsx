import { ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

export interface MenuState {
  x: number
  y: number
  content: ReactNode
}

/** A floating menu at a screen point; closes on outside click, Escape or scroll. */
export function FloatingMenu({ menu, onClose, className = '' }: { menu: MenuState | null; onClose: () => void; className?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)

  useLayoutEffect(() => {
    if (!menu || !ref.current) { setPos(null); return }
    const r = ref.current.getBoundingClientRect()
    const left = Math.max(8, Math.min(menu.x, window.innerWidth - r.width - 8))
    const top = menu.y + r.height + 8 > window.innerHeight ? Math.max(8, menu.y - r.height) : menu.y
    setPos({ left, top })
  }, [menu])

  useEffect(() => {
    if (!menu) return
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onClose() }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    const timer = setTimeout(() => {
      document.addEventListener('mousedown', down)
      document.addEventListener('contextmenu', down)
    }, 0)
    document.addEventListener('keydown', key)
    window.addEventListener('resize', onClose)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('mousedown', down)
      document.removeEventListener('contextmenu', down)
      document.removeEventListener('keydown', key)
      window.removeEventListener('resize', onClose)
    }
  }, [menu, onClose])

  if (!menu) return null
  return createPortal(
    <div ref={ref} className={`menu ${className}`} role="menu"
      style={{ left: pos?.left ?? menu.x, top: pos?.top ?? menu.y, visibility: pos ? 'visible' : 'hidden' }}
      onContextMenu={(e) => e.preventDefault()}>
      {menu.content}
    </div>,
    document.body,
  )
}

export function MenuItem({ icon, children, onClick, danger, shortcut }: {
  icon?: ReactNode; children: ReactNode; onClick: () => void; danger?: boolean; shortcut?: string
}) {
  return (
    <button className={`menu-item${danger ? ' danger' : ''}`} role="menuitem" onClick={onClick}>
      {icon && <span className="menu-icon">{icon}</span>}
      <span className="menu-label">{children}</span>
      {shortcut && <span className="menu-shortcut">{shortcut}</span>}
    </button>
  )
}
