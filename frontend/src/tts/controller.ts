// The frontend half of narration. Go's TTS controller decides what is spoken
// and emits tts:* events; this player synthesizes each sentence with the
// on-device engine, plays it, and reports back with SentenceDone.
import { useSyncExternalStore } from 'react'
import { EventsOn } from '../../wailsjs/runtime/runtime'
import { PlaybackState, SentenceEvent, TTS, TTSStatus, errorMessage } from '../api'
import { SynthResult, Synthesizer } from './synth'
import type { WordTiming } from './engineCore'

export interface TTSView {
  status: TTSStatus | null
  engine: 'unloaded' | 'loading' | 'ready' | 'error'
  engineError: string
  playback: PlaybackState
  sentence: SentenceEvent | null
  buffering: boolean
  lastError: string
  firstAudioMs: number | null
}

const CACHE_LIMIT = 6

/** How long the audio clock may stand still before playback counts as failed. */
const AUDIO_START_TIMEOUT_MS = 5000

const NO_AUDIO = 'Audio playback could not start. Check your sound output device.' +
  (/Linux/.test(navigator.userAgent) ? ' On Linux, also make sure the GStreamer “good” plugins (gst-plugins-good) are installed, then restart the app.' : '')

/** Identifies this window: only the window that started narration plays it. */
export const CLIENT_ID = typeof crypto !== 'undefined' && 'randomUUID' in crypto
  ? crypto.randomUUID()
  : `c${Date.now()}${Math.random().toString(36).slice(2)}`

class TTSPlayer {
  private view: TTSView = {
    status: null,
    engine: 'unloaded',
    engineError: '',
    playback: { session: 0, client: '', state: 'idle', bookId: 0, href: '', index: 0, count: 0, voice: 'F2', speed: 1 },
    sentence: null,
    buffering: false,
    lastError: '',
    firstAudioMs: null,
  }
  private listeners = new Set<() => void>()
  private synth: Synthesizer | null = null
  private audioCtx: AudioContext | null = null
  private source: AudioBufferSourceNode | null = null
  private cache = new Map<string, Promise<SynthResult>>()
  private latestSession = 0
  private playRequestedAt = 0
  private started = false
  // Word timings of the sentence playing now, and when its audio started
  // on the AudioContext clock (which stops while paused).
  private words: WordTiming[] = []
  private wordsOf: SentenceEvent | null = null
  private startedAt = 0
  private audioTimer: ReturnType<typeof setTimeout> | undefined
  private offs: (() => void)[] = []

  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  getView = () => this.view

  private set(patch: Partial<TTSView>) {
    this.view = { ...this.view, ...patch }
    this.listeners.forEach((l) => l())
  }

  /** Subscribes to backend events and preloads the engine. Call once. */
  async start() {
    if (this.started) return
    this.started = true
    this.offs.push(
      EventsOn('tts:state', (s: PlaybackState) => this.onState(s)),
      EventsOn('tts:sentence', (e: SentenceEvent) => this.onSentence(e)),
      EventsOn('tts:ended', () => this.set({ sentence: null, buffering: false })),
      EventsOn('tts:error', (e: { message: string }) => this.set({ lastError: e.message, sentence: null, buffering: false })),
    )
    try {
      const playback = await TTS.state()
      this.set({ playback })
      await this.refreshStatus()
    } catch (e) {
      this.set({ engine: 'error', engineError: errorMessage(e) })
    }
  }

  /** Re-reads availability (the model may be installed while the app runs). */
  async refreshStatus(): Promise<TTSStatus> {
    const status = await TTS.status()
    this.set({ status })
    if (status.available) this.loadEngine(status)
    return status
  }

  /** Removes backend event listeners (used on hot reload). */
  dispose() {
    this.offs.forEach((off) => off())
    this.offs = []
    this.stopSource()
    this.audioCtx?.close()
  }

  private loadEngine(status: TTSStatus) {
    if (this.synth) return
    this.set({ engine: 'loading' })
    const base = new URL(status.engineUrl.replace(/[^/]*$/, ''), window.location.href).href
    this.synth = new Synthesizer(base)
    this.synth.ready.then(
      () => this.set({ engine: 'ready' }),
      (e) => this.set({ engine: 'error', engineError: errorMessage(e) }),
    )
  }

  /** Marks the moment a play was requested, for the first-audio metric. */
  notePlayRequested() {
    this.playRequestedAt = performance.now()
    // A failure here comes up again, and is reported, in play().
    try { this.ensureAudio() } catch (e) { console.warn('[tts] no audio context', e) }
  }

  private ensureAudio(): AudioContext {
    if (!this.audioCtx) this.audioCtx = new AudioContext({ latencyHint: 'interactive' })
    return this.audioCtx
  }

  /**
   * Stops narration with an error if the audio clock does not move. Without a
   * working output (e.g. WebKitGTK lacking GStreamer's autoaudiosink) nothing
   * throws and onended never fires, so narration would hang silently.
   */
  private watchAudio(e: SentenceEvent) {
    clearTimeout(this.audioTimer)
    const ctx = this.audioCtx, src = this.source
    if (!ctx || !src) return
    const from = ctx.currentTime
    this.audioTimer = setTimeout(() => {
      if (this.source !== src || this.view.playback.state !== 'playing' || ctx.currentTime > from) return
      console.error(`[tts] audio did not start (context ${ctx.state})`)
      this.stopSource()
      // Start over with a new context on the next play.
      this.audioCtx = null
      ctx.close().catch(() => {})
      TTS.sentenceFailed(e.session, e.index, NO_AUDIO)
    }, AUDIO_START_TIMEOUT_MS)
  }

  private onState(s: PlaybackState) {
    if (s.session < this.latestSession) return
    if (s.client && s.client !== CLIENT_ID) {
      // Another window is narrating: show its state, play nothing here.
      this.latestSession = s.session
      this.stopSource()
      this.set({ playback: s, sentence: null, buffering: false })
      return
    }
    const prev = this.view.playback
    if (s.session > this.latestSession) {
      this.latestSession = s.session
      this.synth?.cancelBefore(s.session)
    }
    this.set({ playback: s })
    const ctx = this.audioCtx
    if (s.state === 'paused') ctx?.suspend()
    else if (s.state === 'playing' && prev.state === 'paused') {
      ctx?.resume().catch(() => {}) // watchAudio reports it
      if (this.wordsOf) this.watchAudio(this.wordsOf)
    }
    else if (s.state === 'idle') {
      this.stopSource()
      this.set({ sentence: null, buffering: false })
    }
    if (prev.voice !== s.voice || prev.speed !== s.speed) this.cache.clear()
  }

  private key(session: number, index: number, voice: string, speed: number) {
    return `${session}|${index}|${voice}|${speed}`
  }

  private synthFor(session: number, index: number, text: string, voice: string, speed: number, priority: boolean) {
    const k = this.key(session, index, voice, speed)
    let p = this.cache.get(k)
    if (!p) {
      p = this.synth!.synthesize(session, text, voice, speed, priority)
      p.catch(() => this.cache.delete(k))
      this.cache.set(k, p)
      while (this.cache.size > CACHE_LIMIT) this.cache.delete(this.cache.keys().next().value!)
    }
    return p
  }

  private async onSentence(e: SentenceEvent) {
    if (e.session < this.latestSession || e.client !== CLIENT_ID) return
    this.latestSession = e.session
    this.stopSource()
    this.set({ sentence: e, buffering: true, lastError: '' })
    try {
      if (!this.synth) {
        const st = await this.refreshStatus()
        if (!this.synth) throw new Error(st.reason || 'TTS engine not available')
      }
      await this.synth!.ready
      const current = this.synthFor(e.session, e.index, e.text, e.voice, e.speed, true)
      // Prefetch (capped by the backend's queue) while this one plays.
      for (const u of e.upcoming) this.synthFor(e.session, u.index, u.text, e.voice, e.speed, false)
      const res = await current
      if (this.view.sentence !== e) return // superseded while synthesizing
      this.play(e, res)
    } catch (err) {
      if (this.view.sentence !== e) return
      TTS.sentenceFailed(e.session, e.index, errorMessage(err))
    }
  }

  private play(e: SentenceEvent, res: SynthResult) {
    const ctx = this.ensureAudio()
    if (!res.audio.length) {
      TTS.sentenceDone(e.session, e.index)
      return
    }
    const buf = ctx.createBuffer(1, res.audio.length, res.sampleRate)
    buf.copyToChannel(res.audio as Float32Array<ArrayBuffer>, 0)
    const src = ctx.createBufferSource()
    src.buffer = buf
    src.connect(ctx.destination)
    src.onended = () => {
      if (this.source !== src) return
      this.source = null
      TTS.sentenceDone(e.session, e.index)
    }
    this.source = src
    if (this.view.playback.state !== 'paused' && ctx.state === 'suspended') ctx.resume().catch(() => {}) // watchAudio reports it
    src.start()
    this.startedAt = ctx.currentTime
    this.words = res.words
    this.wordsOf = e
    this.watchAudio(e)
    const patch: Partial<TTSView> = { buffering: false }
    if (this.playRequestedAt) {
      patch.firstAudioMs = Math.round(performance.now() - this.playRequestedAt)
      console.info(`[tts] first audio after ${patch.firstAudioMs} ms`)
      this.playRequestedAt = 0
    }
    this.set(patch)
  }

  /**
   * The word (index into sentence.text.split(' ')) being spoken now, or -1
   * between words. Polled per animation frame by the reading surface.
   */
  currentWord(sentence: SentenceEvent | null): number {
    if (!sentence || sentence !== this.wordsOf || !this.source || !this.audioCtx) return -1
    const t = this.audioCtx.currentTime - this.startedAt - (this.audioCtx.outputLatency || 0)
    for (const w of this.words) {
      if (t < w.t0) return -1
      if (t < w.t1) return w.word
    }
    return -1
  }

  private stopSource() {
    clearTimeout(this.audioTimer)
    const s = this.source
    this.source = null
    this.wordsOf = null
    if (s) {
      s.onended = null
      try { s.stop() } catch { /* already stopped */ }
    }
  }
}

export const ttsPlayer = new TTSPlayer()

// In development, a hot-reloaded module must not leave the old player listening.
if (import.meta.hot) import.meta.hot.dispose(() => ttsPlayer.dispose())

export function useTTS(): TTSView {
  return useSyncExternalStore(ttsPlayer.subscribe, ttsPlayer.getView)
}
