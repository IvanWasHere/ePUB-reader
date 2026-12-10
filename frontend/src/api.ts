// Typed wrappers around the generated Wails bindings. The generated model
// classes carry helper methods, so plain objects are passed through `any`.
import * as LibraryAPI from '../wailsjs/go/services/Library'
import * as BookAPI from '../wailsjs/go/services/Book'
import * as HighlightAPI from '../wailsjs/go/services/Highlight'
import * as BookmarkAPI from '../wailsjs/go/services/Bookmark'
import * as ProgressAPI from '../wailsjs/go/services/Progress'
import * as SettingsAPI from '../wailsjs/go/services/Settings'
import * as TTSAPI from '../wailsjs/go/services/TTS'
import * as AboutAPI from '../wailsjs/go/services/About'

export interface BookEntry {
  id: number
  title: string
  author: string
  coverUrl: string
  progress: number
  importedAt: number
  lastReadAt: number
}

export interface ImportResult {
  imported: BookEntry[]
  duplicate: BookEntry[]
  errors: { path: string; message: string }[]
}

export interface TOCEntry {
  title: string
  href: string
  children: TOCEntry[]
}

export interface SpineEntry {
  index: number
  href: string
  title: string
  chapterId: number
  linear: boolean
}

export interface Position {
  href: string
  offset: number
  fraction: number
}

export interface OpenedBook {
  id: number
  title: string
  author: string
  language: string
  spine: SpineEntry[]
  toc: TOCEntry[]
  position: Position | null
  percent: number
}

export interface ChapterContent {
  href: string
  index: number
  title: string
  html: string
}

export type HighlightColor = 'yellow' | 'green' | 'blue' | 'pink' | 'purple'
export const HIGHLIGHT_COLORS: HighlightColor[] = ['yellow', 'green', 'blue', 'pink', 'purple']

export interface HighlightItem {
  id: number
  bookId: number
  href: string
  chapterTitle: string
  chapterIndex: number
  start: number
  end: number
  text: string
  color: HighlightColor
  createdAt: number
}

export interface BookmarkItem {
  id: number
  bookId: number
  href: string
  chapterTitle: string
  chapterIndex: number
  offset: number
  fraction: number
  label: string
  createdAt: number
}

export interface TextBlock {
  start: number
  text: string
}

export interface TTSStatus {
  available: boolean
  reason: string
  engine: string
  voices: string[]
  modelUrl: string
  engineUrl: string
}

export type PlaybackStateName = 'idle' | 'playing' | 'paused'

export interface PlaybackState {
  session: number
  client: string
  state: PlaybackStateName
  bookId: number
  href: string
  index: number
  count: number
  voice: string
  speed: number
}

export interface SentenceEvent {
  session: number
  client: string
  bookId: number
  href: string
  index: number
  count: number
  start: number
  end: number
  text: string
  voice: string
  speed: number
  upcoming: { index: number; text: string }[]
}

const a = (x: unknown) => x as any

export const Library = {
  list: () => LibraryAPI.List() as Promise<BookEntry[]>,
  import: (paths: string[]) => LibraryAPI.Import(paths) as Promise<ImportResult>,
  chooseAndImport: () => LibraryAPI.ChooseAndImport() as Promise<ImportResult>,
  remove: (id: number) => LibraryAPI.Remove(id),
}

export const Book = {
  open: (id: number) => BookAPI.Open(id) as Promise<OpenedBook>,
  getChapter: (id: number, href: string) => BookAPI.GetChapter(id, href) as Promise<ChapterContent>,
  openExternal: (url: string) => BookAPI.OpenExternal(url),
}

export const Highlight = {
  list: (bookId: number) => HighlightAPI.List(bookId) as Promise<HighlightItem[]>,
  save: (h: Omit<HighlightItem, 'id' | 'chapterTitle' | 'chapterIndex' | 'createdAt'>) =>
    HighlightAPI.Save(a(h)) as Promise<HighlightItem>,
  setColor: (id: number, color: HighlightColor) => HighlightAPI.SetColor(id, color) as Promise<HighlightItem>,
  delete: (id: number) => HighlightAPI.Delete(id),
}

export const Bookmark = {
  list: (bookId: number) => BookmarkAPI.List(bookId) as Promise<BookmarkItem[]>,
  save: (b: { bookId: number; href: string; offset: number; fraction: number; label: string }) =>
    BookmarkAPI.Save(a(b)) as Promise<BookmarkItem>,
  rename: (id: number, label: string) => BookmarkAPI.Rename(id, label),
  delete: (id: number) => BookmarkAPI.Delete(id),
}

export const Progress = {
  save: (p: { bookId: number; href: string; offset: number; fraction: number; percent: number }) => ProgressAPI.Save(a(p)),
}

export const Settings = {
  getAll: () => SettingsAPI.GetAll() as Promise<Record<string, string>>,
  set: (key: string, value: string) => SettingsAPI.Set(key, value),
}

export const TTS = {
  status: () => TTSAPI.Status() as Promise<TTSStatus>,
  state: () => TTSAPI.State() as Promise<PlaybackState>,
  play: (req: { client: string; bookId: number; href: string; blocks: TextBlock[]; from: number; until: number }) =>
    TTSAPI.Play(a(req)) as Promise<PlaybackState>,
  pause: () => TTSAPI.Pause() as Promise<PlaybackState>,
  resume: () => TTSAPI.Resume() as Promise<PlaybackState>,
  stop: () => TTSAPI.Stop() as Promise<PlaybackState>,
  skip: (delta: number) => TTSAPI.Skip(delta) as Promise<PlaybackState>,
  setVoice: (v: string) => TTSAPI.SetVoice(v) as Promise<PlaybackState>,
  setSpeed: (s: number) => TTSAPI.SetSpeed(s) as Promise<PlaybackState>,
  sentenceDone: (session: number, index: number) => TTSAPI.SentenceDone(session, index),
  sentenceFailed: (session: number, index: number, message: string) => TTSAPI.SentenceFailed(session, index, message),
}

export const About = {
  licenses: () => AboutAPI.Licenses() as Promise<{ title: string; text: string }[]>,
}

export function errorMessage(e: unknown): string {
  if (typeof e === 'string') return e
  if (e instanceof Error) return e.message
  return String(e)
}
