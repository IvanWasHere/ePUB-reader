# Bundled models

`tiny-voca/` holds the on-device TTS engine and weights that are embedded into
the app binary at build time and served to the web view under `/tts/`.

It is filled by `scripts/fetch-tiny-voca.sh` (not committed: see `.gitignore`).
Expected layout:

    tiny-voca/
      tiny-voca.gguf        # 8 MB packed weights + phonemizer tables (gguf/tiny-voca-js.gguf)
      tiny-voca.js          # model + GGUF reader (plain JS, no dependencies)
      text.js               # sentence splitting helpers
      dizione/*.js          # phonemizer
      LICENSE               # Apache-2.0

A copy placed in the app's data directory (`<data dir>/models/tiny-voca/`)
takes precedence over the embedded one, so the model can be installed or
updated without rebuilding.
