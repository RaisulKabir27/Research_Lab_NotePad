/// <reference types="vitest/config" />
import { cpSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import pkg from './package.json' with { type: 'json' }

// PDF.js loads these on demand (Asian fonts, base-14 fonts, JPEG 2000 and
// JBIG2 scans). They are copied next to the app so that they work offline.
function pdfjsAssets(): Plugin {
  const src = resolve('node_modules/pdfjs-dist')
  return {
    name: 'pdfjs-assets',
    buildStart() {
      const dest = resolve('public/pdfjs')
      if (existsSync(dest)) return
      for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
        cpSync(`${src}/${dir}`, `${dest}/${dir}`, { recursive: true })
      }
    },
  }
}

export default defineConfig({
  // Relative URLs, so the same build works at any address or sub-folder.
  base: './',
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  plugins: [
    pdfjsAssets(),
    react(),
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['icons/*.png', 'favicon.svg'],
      manifest: {
        name: 'ResearchLab',
        short_name: 'ResearchLab',
        description: 'Read, mark up and ask about research papers',
        start_url: './',
        scope: './',
        id: './',
        display: 'standalone',
        background_color: '#dfe6e1',
        theme_color: '#f5f8f6',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,mjs,css,html,svg,png,woff2,bcmap,pfb,ttf,wasm,icc}'],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        cleanupOutdatedCaches: true,
        navigateFallback: 'index.html',
      },
    }),
  ],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      output: {
        // Some static hosts do not know the .mjs type and would refuse to run the PDF worker.
        assetFileNames: (a) =>
          a.names.some((n) => n.endsWith('.mjs'))
            ? 'assets/[name]-[hash].js'
            : 'assets/[name]-[hash][extname]',
      },
    },
  },
  test: {
    environment: 'jsdom',
    include: ['tests/unit/**/*.test.{ts,tsx}'],
    setupFiles: ['tests/unit/setup.ts'],
  },
})
