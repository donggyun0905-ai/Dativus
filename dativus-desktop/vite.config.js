import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Tauri가 띄우는 개발 서버 설정
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  envPrefix: ['VITE_', 'TAURI_'],
  build: { target: 'es2022', outDir: 'dist' },
})
