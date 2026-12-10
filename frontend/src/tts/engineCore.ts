// Loads the tiny-voca engine (plain-JS model + phonemizer) from the files the
// Go backend serves under /tts/, and turns a sentence into 24 kHz PCM.
// Used inside the TTS worker, or on the main thread if workers are unavailable.

export interface LoadedEngine {
  sampleRate: number
  synthesize(text: string, voice: string, speed: number): Float32Array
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
  const phonemizer = await dizione.fromGGUF(file)
  const limit: number = voca.config.max_tokens - 12
  const sampleRate: number = voca.config.sample_rate

  return {
    sampleRate,
    synthesize(text, voice, speed) {
      const chunks: Float32Array[] = textUtils
        .utterancesOf(text, phonemizer, limit)
        .map(({ ids, stress }: { ids: number[]; stress: number[] }, seed: number) =>
          voca.synthesize(ids, stress, { voice, speed, seed }).audio as Float32Array)
      const total = chunks.reduce((n, c) => n + c.length, 0)
      const whole = new Float32Array(total)
      let at = 0
      for (const c of chunks) { whole.set(c, at); at += c.length }
      return total ? (textUtils.limited(whole) as Float32Array) : whole
    },
  }
}
