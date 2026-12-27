// Draws the app icons from public/favicon.svg. Run after changing the logo: node scripts/make-icons.mjs
import { readFileSync, writeFileSync } from 'node:fs'
import { chromium } from '@playwright/test'

const svg = readFileSync('public/favicon.svg', 'utf8')
const browser = await chromium.launch()
const page = await browser.newPage()
const icons = [
  ['icon-192.png', 192, 1],
  ['icon-512.png', 512, 1],
  ['apple-touch-icon.png', 180, 1],
  // Android trims maskable icons, so the drawing is smaller there.
  ['icon-maskable-512.png', 512, 0.8],
]
for (const [name, size, k] of icons) {
  await page.setViewportSize({ width: size, height: size })
  await page.setContent(
    `<style>body{margin:0;background:#0e6b50;display:grid;place-items:center;height:100vh}svg{width:${size * k}px;height:${size * k}px}</style>${svg}`,
  )
  writeFileSync(`public/icons/${name}`, await page.screenshot())
}
await browser.close()
