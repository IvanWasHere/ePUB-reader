// Background synthesis worker. Jobs run one at a time; the sentence being
// played now jumps ahead of prefetches, and jobs of an old session are dropped.
import { loadEngine, LoadedEngine } from './engineCore'

type Job = { id: number; session: number; text: string; voice: string; speed: number }

let engine: Promise<LoadedEngine> | null = null
const queue: Job[] = []
let running = false

function post(msg: unknown, transfer: Transferable[] = []) {
  ;(self as unknown as { postMessage: (m: unknown, t: Transferable[]) => void }).postMessage(msg, transfer)
}

async function pump() {
  if (running) return
  running = true
  try {
    while (queue.length) {
      const job = queue.shift()!
      try {
        const eng = await engine!
        const t0 = performance.now()
        const { audio, words } = eng.synthesize(job.text, job.voice, job.speed)
        post({ type: 'audio', id: job.id, audio, words, sampleRate: eng.sampleRate, ms: performance.now() - t0 }, [audio.buffer])
      } catch (e) {
        post({ type: 'error', id: job.id, message: e instanceof Error ? e.message : String(e) })
      }
      // Let cancel/priority messages in between jobs.
      await new Promise((r) => setTimeout(r, 0))
    }
  } finally {
    running = false
  }
}

self.onmessage = (e: MessageEvent) => {
  const m = e.data
  switch (m.type) {
    case 'init':
      engine = loadEngine(m.baseUrl)
      engine.then(
        (eng) => post({ type: 'ready', sampleRate: eng.sampleRate }),
        (err) => post({ type: 'init-error', message: err instanceof Error ? err.message : String(err) }),
      )
      break
    case 'synth': {
      const job: Job = { id: m.id, session: m.session, text: m.text, voice: m.voice, speed: m.speed }
      if (m.priority) queue.unshift(job)
      else queue.push(job)
      pump()
      break
    }
    case 'cancel': // drop queued jobs of sessions before m.session
      for (let i = queue.length - 1; i >= 0; i--) {
        if (queue[i].session < m.session) {
          post({ type: 'error', id: queue[i].id, message: 'cancelled', cancelled: true })
          queue.splice(i, 1)
        }
      }
      break
  }
}
