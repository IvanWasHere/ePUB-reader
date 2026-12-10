import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  // The TTS worker loads the tiny-voca engine with dynamic import().
  worker: { format: 'es' },
  build: { target: 'es2022' },
})
