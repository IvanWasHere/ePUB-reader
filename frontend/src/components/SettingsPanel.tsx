import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { FontFamily, Theme, useSettings } from '../settings'
import { useTTS } from '../tts/controller'
import { modKey } from '../lib/keys'

const THEMES: { id: Theme; label: string }[] = [
  { id: 'light', label: 'Light' },
  { id: 'sepia', label: 'Sepia' },
  { id: 'dark', label: 'Dark' },
]
const FONTS: { id: FontFamily; label: string }[] = [
  { id: 'serif', label: 'Serif' },
  { id: 'sans', label: 'Sans' },
  { id: 'dyslexic', label: 'Readable' },
]

export const SHORTCUTS: [string, string][] = [
  [`${modKey}B`, 'Distraction-free mode'],
  [`${modKey}L`, 'Collapse / expand library'],
  [`${modKey}O`, 'Import EPUB'],
  [`${modKey}D`, 'Bookmark this page'],
  [`${modKey}.`, 'Narration play / pause'],
  ['Esc', 'Stop narration / exit focus'],
  ['← →', 'Previous / next chapter'],
  [`${modKey}= / ${modKey}−`, 'Font size'],
]

export function SettingsPanel({ anchor, onClose }: { anchor: DOMRect | null; onClose: () => void }) {
  const { settings, update } = useSettings()
  const tts = useTTS()
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)

  useLayoutEffect(() => {
    if (!anchor || !ref.current) return
    const r = ref.current.getBoundingClientRect()
    let left = anchor.right - r.width
    if (left < 8) left = Math.min(anchor.left, window.innerWidth - r.width - 8)
    let top = anchor.bottom + 8
    if (top + r.height > window.innerHeight - 8) top = Math.max(8, anchor.top - r.height - 8)
    if (anchor.left < 80) { left = anchor.right + 8; top = Math.max(8, Math.min(anchor.top, window.innerHeight - r.height - 8)) }
    setPos({ left: Math.max(8, left), top })
  }, [anchor])

  useEffect(() => {
    if (!anchor) return
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onClose() }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    const t = setTimeout(() => document.addEventListener('mousedown', down), 0)
    document.addEventListener('keydown', key)
    return () => { clearTimeout(t); document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key) }
  }, [anchor, onClose])

  if (!anchor) return null
  return createPortal(
    <div ref={ref} className="popover settings-panel" role="dialog" aria-label="Reading settings"
      style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? 'visible' : 'hidden' }}>
      <section>
        <h3>Theme</h3>
        <div className="theme-row">
          {THEMES.map((t) => (
            <button key={t.id} className={`theme-chip theme-${t.id}${settings.theme === t.id ? ' on' : ''}`} onClick={() => update('theme', t.id)} aria-pressed={settings.theme === t.id}>
              <span className="theme-sample">Aa</span>{t.label}
            </button>
          ))}
        </div>
      </section>
      <section>
        <h3>Font</h3>
        <div className="segmented wide">
          {FONTS.map((f) => (
            <button key={f.id} className={`font-${f.id}${settings.fontFamily === f.id ? ' on' : ''}`} onClick={() => update('fontFamily', f.id)}>{f.label}</button>
          ))}
        </div>
        <label className="range-row">
          <span>Size</span>
          <input type="range" min={14} max={30} step={1} value={settings.fontSize} onChange={(e) => update('fontSize', Number(e.target.value))} />
          <span className="range-value">{settings.fontSize}px</span>
        </label>
        <label className="range-row">
          <span>Spacing</span>
          <input type="range" min={1.3} max={2.1} step={0.05} value={settings.lineHeight} onChange={(e) => update('lineHeight', Number(e.target.value))} />
          <span className="range-value">{settings.lineHeight.toFixed(2)}</span>
        </label>
      </section>
      <section>
        <h3>Narration <span className="muted small">tiny-voca, on-device</span></h3>
        {tts.status && !tts.status.available ? (
          <p className="note">{tts.status.reason}</p>
        ) : tts.engine === 'error' ? (
          <p className="note">Engine failed to load: {tts.engineError}</p>
        ) : (
          <>
            <label className="range-row">
              <span>Speed</span>
              <input type="range" min={0.75} max={2} step={0.25} value={settings.ttsSpeed} onChange={(e) => update('ttsSpeed', Number(e.target.value))} />
              <span className="range-value">{settings.ttsSpeed}×</span>
            </label>
            <div className="row">
              <span>Voice</span>
              <div className="segmented">
                {(tts.status?.voices ?? ['F2', 'M2']).map((v) => (
                  <button key={v} className={settings.ttsVoice === v ? 'on' : ''} onClick={() => update('ttsVoice', v)}>{v}</button>
                ))}
              </div>
            </div>
            {tts.firstAudioMs !== null && <p className="muted small">Last start-up latency: {tts.firstAudioMs} ms</p>}
          </>
        )}
        <label className="check-row">
          <input type="checkbox" checked={settings.ttsFollowNavigation} onChange={(e) => update('ttsFollowNavigation', e.target.checked)} />
          <span>Follow when I scroll or change chapter</span>
        </label>
      </section>
      <section>
        <h3>Keyboard shortcuts</h3>
        <dl className="shortcuts">
          {SHORTCUTS.map(([k, v]) => <div key={k}><dt><kbd>{k}</kbd></dt><dd>{v}</dd></div>)}
        </dl>
      </section>
    </div>,
    document.body,
  )
}
