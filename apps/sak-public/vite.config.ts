import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// De publieke meldpagina is een eigen, kleine bundel: wie meldt, laadt niets
// van de meldkamer. In productie serveert de API hem op /{opdrachtgever}/{project};
// de bestanden staan onder /publiek-assets zodat ze niet botsen met de suite.
export default defineConfig({
  plugins: [react()],
  build: { assetsDir: 'publiek-assets' },
  server: { proxy: { '/api': 'http://127.0.0.1:8000' } },
})
