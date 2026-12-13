import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Dev-only proxy: lets the dev server call the backend on the same origin,
// so login works even when the backend only allows the deployed web origin.
// Point it elsewhere with VITE_API_PROXY.
const backend = process.env.VITE_API_PROXY || 'http://localhost:5000'

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': { target: backend, changeOrigin: true },
      '/uploads': { target: backend, changeOrigin: true },
      '/socket.io': { target: backend, changeOrigin: true, ws: true },
    },
  },
})
