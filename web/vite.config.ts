import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Relative base: the same build is served by FastAPI on the PC and bundled into the Android app.
export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  server: {
    fs: { allow: ['..'] }, // shared/rules.json lives one level up
    proxy: { '/api': 'http://127.0.0.1:8000' },
  },
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 900 },
  test: { environment: 'jsdom' },
})
