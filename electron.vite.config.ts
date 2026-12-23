import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  main: {
    build: { rollupOptions: { input: 'src/main/index.ts' } }
  },
  preload: {
    build: { rollupOptions: { input: 'src/preload/index.ts' } }
  },
  renderer: {
    root: 'src/renderer',
    plugins: [react(), tailwindcss()],
    // Inlined data: assets would need a looser security policy.
    build: { rollupOptions: { input: 'src/renderer/index.html' }, assetsInlineLimit: 0 }
  }
})
