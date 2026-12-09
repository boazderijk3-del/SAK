import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// De publieke website: een losse, statische site (eigen Render static site).
// Hij leest alleen /api/kaart van SAK, één bestand dat de server elke vijf
// minuten ververst. Drukte op de site raakt de meldkamer zo niet.
export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/api': 'http://127.0.0.1:8000' } },
})
