import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from 'react'
import { Settings as SettingsAPI } from './api'

export type Theme = 'light' | 'sepia' | 'dark'
export type FontFamily = 'serif' | 'sans' | 'dyslexic'
export type LibraryView = 'grid' | 'list'
export type LibrarySort = 'recent' | 'title' | 'author' | 'progress'
export type BookTab = 'chapters' | 'highlights' | 'bookmarks'
/** scroll: one continuous page; single / double: paged, one or two pages side by side. */
export type ReaderLayout = 'scroll' | 'single' | 'double'

export interface AppSettings {
  libraryCollapsed: boolean
  libraryView: LibraryView
  librarySort: LibrarySort
  bookSidebarVisible: boolean
  bookTab: BookTab
  /** Panel widths in px, set by dragging the separators. */
  libraryWidth: number
  bookSidebarWidth: number
  theme: Theme
  fontFamily: FontFamily
  fontSize: number
  lineHeight: number
  readerLayout: ReaderLayout
  /** The one-page layout the two-page toggle returns to. */
  readerLayoutOne: 'scroll' | 'single'
  ttsVoice: string
  ttsSpeed: number
  ttsFollowNavigation: boolean
  /** Karaoke-style highlight of the word being spoken. */
  ttsWordHighlight: boolean
}

export const DEFAULTS: AppSettings = {
  libraryCollapsed: false,
  libraryView: 'grid',
  librarySort: 'recent',
  bookSidebarVisible: true,
  bookTab: 'chapters',
  libraryWidth: 272,
  bookSidebarWidth: 280,
  theme: 'light',
  fontFamily: 'serif',
  fontSize: 19,
  lineHeight: 1.65,
  readerLayout: 'scroll',
  readerLayoutOne: 'scroll',
  ttsVoice: 'F2',
  ttsSpeed: 1,
  ttsFollowNavigation: true,
  ttsWordHighlight: true,
}

function parse(raw: Record<string, string>): AppSettings {
  const s: any = { ...DEFAULTS }
  for (const [k, def] of Object.entries(DEFAULTS)) {
    const v = raw[k]
    if (v === undefined) continue
    if (typeof def === 'boolean') s[k] = v === 'true'
    else if (typeof def === 'number') s[k] = Number.isFinite(Number(v)) ? Number(v) : def
    else s[k] = v
  }
  return s
}

interface Ctx {
  settings: AppSettings
  loaded: boolean
  update: <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => void
}

const SettingsContext = createContext<Ctx>({ settings: DEFAULTS, loaded: false, update: () => {} })

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState(DEFAULTS)
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    SettingsAPI.getAll()
      .then((raw) => setSettings(parse(raw)))
      .catch((e) => console.error('settings', e))
      .finally(() => setLoaded(true))
  }, [])

  const update = useCallback(<K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
    setSettings((s) => ({ ...s, [key]: value }))
    SettingsAPI.set(key, String(value)).catch((e) => console.error('settings', e))
  }, [])

  return <SettingsContext.Provider value={{ settings, loaded, update }}>{children}</SettingsContext.Provider>
}

export const useSettings = () => useContext(SettingsContext)
