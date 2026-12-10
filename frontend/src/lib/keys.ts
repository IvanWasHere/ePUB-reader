export const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
export const modKey = isMac ? '⌘' : 'Ctrl+'

/** True for Cmd on macOS, Ctrl elsewhere. */
export function hasMod(e: KeyboardEvent | React.KeyboardEvent) {
  return isMac ? e.metaKey : e.ctrlKey
}

export function isTyping(e: Event) {
  const t = e.target as HTMLElement | null
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)
}

export function relativeTime(ms: number): string {
  const d = Date.now() - ms
  const min = 60_000, hr = 60 * min, day = 24 * hr
  if (d < min) return 'just now'
  if (d < hr) return `${Math.floor(d / min)} min ago`
  if (d < day) return `${Math.floor(d / hr)} h ago`
  if (d < 7 * day) return `${Math.floor(d / day)} d ago`
  return new Date(ms).toLocaleDateString()
}
