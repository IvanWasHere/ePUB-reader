// Client for the synthesis worker, with a main-thread fallback for web views
// that cannot start module workers or load the engine inside one.
import { loadEngine, LoadedEngine, WordTiming } from './engineCore'

export interface SynthResult {
  audio: Float32Array
  sampleRate: number
  words: WordTiming[]
}

type Pending = { resolve: (r: SynthResult) => void; reject: (e: Error) => void }

export class Synthesizer {
  private worker: Worker | null = null
  private local: Promise<LoadedEngine> | null = null
  private pending = new Map<number, Pending>()
  private nextId = 1
  readonly ready: Promise<void>

  constructor(baseUrl: string) {
    this.ready = this.start(baseUrl)
  }

  private start(baseUrl: string): Promise<void> {
    try {
      const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
      return new Promise<void>((resolve, reject) => {
        const fallBack = (reason: string) => {
          w.terminate()
          this.worker = null
          // Jobs the worker had accepted will never be answered.
          for (const id of [...this.pending.keys()]) this.settle(id, new Error(reason))
          this.startLocal(baseUrl, reason).then(resolve, reject)
        }
        w.onmessage = (e) => {
          const m = e.data
          if (m.type === 'ready') { this.worker = w; resolve() }
          else if (m.type === 'init-error') fallBack(m.message)
          else if (m.type === 'audio') this.settle(m.id, null, { audio: m.audio, words: m.words ?? [], sampleRate: m.sampleRate })
          else if (m.type === 'error') this.settle(m.id, new Error(m.message))
        }
        w.onerror = (e) => {
          // The worker script itself failed.
          e.preventDefault()
          fallBack(e.message || 'the synthesis worker failed')
        }
        w.postMessage({ type: 'init', baseUrl })
      })
    } catch (e) {
      return this.startLocal(baseUrl, String(e))
    }
  }

  private startLocal(baseUrl: string, reason: string): Promise<void> {
    console.warn(`[tts] worker unavailable (${reason}); synthesizing on the main thread`)
    this.local = loadEngine(baseUrl)
    return this.local.then(() => undefined)
  }

  private settle(id: number, err: Error | null, res?: SynthResult) {
    const p = this.pending.get(id)
    if (!p) return
    this.pending.delete(id)
    if (err) p.reject(err)
    else p.resolve(res!)
  }

  synthesize(session: number, text: string, voice: string, speed: number, priority: boolean): Promise<SynthResult> {
    const id = this.nextId++
    return new Promise<SynthResult>((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      if (this.worker) {
        this.worker.postMessage({ type: 'synth', id, session, text, voice, speed, priority })
      } else if (this.local) {
        this.local.then((eng) => {
          // Yield so the UI can paint between sentences.
          setTimeout(() => {
            try {
              this.settle(id, null, { ...eng.synthesize(text, voice, speed), sampleRate: eng.sampleRate })
            } catch (e) {
              this.settle(id, e instanceof Error ? e : new Error(String(e)))
            }
          }, 0)
        }, (e) => this.settle(id, e))
      } else {
        this.settle(id, new Error('synthesizer not ready'))
      }
    })
  }

  cancelBefore(session: number) {
    this.worker?.postMessage({ type: 'cancel', session })
  }
}
