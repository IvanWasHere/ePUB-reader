// Loads the tiny-voca engine (plain-JS model + phonemizer) from the files the
// Go backend serves under /tts/, and turns a sentence into 24 kHz PCM plus
// per-word timings (for karaoke-style highlighting).
// Used inside the TTS worker, or on the main thread if workers are unavailable.

/** When a word of the sentence is spoken. `word` indexes text.split(' '). */
export interface WordTiming {
  word: number
  t0: number // seconds from the start of the audio
  t1: number
}

export interface Synthesized {
  audio: Float32Array
  words: WordTiming[]
}

export interface LoadedEngine {
  sampleRate: number
  synthesize(text: string, voice: string, speed: number): Synthesized
}

interface Phonemes { ids: number[]; stress: number[]; symbols: string[] }
interface Phonemizer { phonemize(text: string): Phonemes }

/** A piece of the sentence that is synthesized in one go. */
interface Utterance extends Phonemes {
  firstWord: number // index of its first word in the sentence
  words: string[]
}

// Sentence splitting as in tiny-voca's text.js (Apache-2.0), but keeping
// track of which words of the input each utterance covers.
const ABBREVIATIONS = /(?:\b(?:mr|mrs|ms|dr|prof|sr|jr|st|vs|etc|no|inc|ltd|co|e\.g|i\.e|a\.m|p\.m)|\b[A-Z])\.$/i
const SPEAKABLE = /[\p{L}\p{N}]/u

function sentences(text: string): string[] {
  const parts: string[] = []
  let current = ''
  for (const piece of text.split(/(?<=[.!?…]["')\]]?)\s+(?=["'(\[]?[A-Z0-9])/)) {
    current = current ? current + ' ' + piece : piece
    if (!ABBREVIATIONS.test(current)) { parts.push(current); current = '' }
  }
  if (current) parts.push(current)
  return parts
}

function finished(text: string): string {
  const last = text.split(' ').pop()!
  const marked = SPEAKABLE.test(last) ? /[.!?…,;:]["'”’)\]»]*$/.test(last) : /[.!?…]/.test(last) || /^[,;:]$/.test(last)
  return marked ? text : text + '.'
}

function utterancesOf(text: string, phonemizer: Phonemizer, limit: number): Utterance[] {
  const out: Utterance[] = []
  let word = 0
  const fit = (piece: string) => {
    const words = piece.split(' ')
    const firstWord = word
    const skip = () => { word = firstWord + words.length }
    if (!SPEAKABLE.test(piece)) return skip()
    let result: Phonemes
    try {
      result = phonemizer.phonemize(piece)
    } catch (e) {
      if (!(e instanceof Error) || e.message !== 'the text has nothing to pronounce') throw e
      return skip()
    }
    if (result.ids.length <= limit) {
      out.push({ ...result, firstWord, words })
      return skip()
    }
    const parts = piece.split(/(?<=[,;:—])\s+/)
    if (parts.length > 1) return parts.forEach(fit)
    if (words.length < 2) return skip()
    const half = Math.ceil(words.length / 2)
    fit(words.slice(0, half).join(' '))
    fit(words.slice(half).join(' '))
  }
  const clean = text.replace(/\s+/g, ' ').trim()
  if (clean) sentences(finished(clean)).forEach(fit)
  return out
}

/** Phoneme-word spans [startFrame, endFrame) between pauses and punctuation. */
function spokenWords(symbols: string[], durations: Int32Array): [number, number][] {
  const spans: [number, number][] = []
  let frame = 0
  let open = -1
  for (let i = 0; i < symbols.length; i++) {
    const boundary = symbols[i].startsWith("<") || !/\p{L}/u.test(symbols[i]) // <bos>, <sp>, <eos>, punctuation
    if (boundary && open >= 0) { spans.push([open, frame]); open = -1 }
    if (!boundary && open < 0) open = frame
    frame += durations[i]
  }
  if (open >= 0) spans.push([open, frame])
  return spans
}

/** Times the utterance's text words, given its spoken words (in frames). */
function timeWords(u: Utterance, spans: [number, number][], secondsPerFrame: number, offset: number): WordTiming[] {
  if (!spans.length) return []
  const at = (f: number) => offset + f * secondsPerFrame
  const speakable = u.words.map((w, i) => ({ w, i })).filter(({ w }) => SPEAKABLE.test(w))
  if (speakable.length === spans.length) {
    return speakable.map(({ i }, k) => ({ word: u.firstWord + i, t0: at(spans[k][0]), t1: at(spans[k][1]) }))
  }
  // The phonemizer expanded or merged words (numbers, abbreviations):
  // spread the text words over the speech by their length.
  const from = spans[0][0], to = spans[spans.length - 1][1]
  const total = speakable.reduce((n, { w }) => n + w.length, 0) || 1
  let acc = 0
  return speakable.map(({ w, i }) => {
    const t0 = from + (to - from) * acc / total
    acc += w.length
    return { word: u.firstWord + i, t0: at(t0), t1: at(from + (to - from) * acc / total) }
  })
}

export async function loadEngine(baseUrl: string): Promise<LoadedEngine> {
  const url = (name: string) => new URL(name, baseUrl).href
  // The engine is not part of the bundle: it is installed next to the model.
  const [model, dizione, textUtils, gguf] = await Promise.all([
    import(/* @vite-ignore */ url('tiny-voca.js')),
    import(/* @vite-ignore */ url('dizione/engine.js')),
    import(/* @vite-ignore */ url('text.js')),
    fetch(url('tiny-voca.gguf')).then((r) => {
      if (!r.ok) throw new Error(`tiny-voca.gguf: HTTP ${r.status}`)
      return r.arrayBuffer()
    }),
  ])
  const file = model.readGGUF(gguf)
  const voca = new model.TinyVoca(file)
  const phonemizer: Phonemizer = await dizione.fromGGUF(file)
  const limit: number = voca.config.max_tokens - 12
  const sampleRate: number = voca.config.sample_rate
  const secondsPerFrame: number = voca.config.hop / sampleRate

  return {
    sampleRate,
    synthesize(text, voice, speed) {
      const chunks: Float32Array[] = []
      const words: WordTiming[] = []
      let samples = 0
      utterancesOf(text, phonemizer, limit).forEach((u, seed) => {
        const r = voca.synthesize(u.ids, u.stress, { voice, speed, seed })
        const audio = r.audio as Float32Array
        words.push(...timeWords(u, spokenWords(u.symbols, r.durations), secondsPerFrame, samples / sampleRate))
        chunks.push(audio)
        samples += audio.length
      })
      const whole = new Float32Array(samples)
      let at = 0
      for (const c of chunks) { whole.set(c, at); at += c.length }
      return { audio: samples ? (textUtils.limited(whole) as Float32Array) : whole, words }
    },
  }
}
