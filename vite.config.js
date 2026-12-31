import { defineConfig } from 'vite'
export default defineConfig({
  base: './',
  optimizeDeps: { exclude: ['physx-js-webidl'] },
  build: { target: 'es2022' },
})
