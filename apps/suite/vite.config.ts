import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // Lokaal tegen services/api: `VITE_SESSIE=api npm run dev:suite`, met de
  // API op poort 8000. In productie serveert de API de app zelf (zelfde adres).
  server: { proxy: { '/api': 'http://127.0.0.1:8000' } },
})
