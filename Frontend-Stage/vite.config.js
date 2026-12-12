import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue()],
  server: {
    host: '127.0.0.1',
    port: 3001,
    strictPort: true,
    proxy: {
      '/api': {
        target: process.env.VITE_API_BASE || 'http://127.0.0.1:8080',
        changeOrigin: true,
        timeout: 180000,
      },
      '/obs-media': {
        target: process.env.VITE_OBS_PROXY_TARGET || 'https://backup0527.obs.cn-east-3.myhuaweicloud.com',
        changeOrigin: true,
        rewrite: path => path.replace(/^\/obs-media/, ''),
        secure: true,
      },
      '/manifest-remote': {
        target: process.env.VITE_MANIFEST_PROXY_TARGET || process.env.VITE_OBS_PROXY_TARGET
          || 'https://backup0527.obs.cn-east-3.myhuaweicloud.com',
        changeOrigin: true,
        rewrite: path => path.replace(/^\/manifest-remote/, ''),
        secure: true,
      },
    },
  },
  build: { outDir: 'dist', sourcemap: false },
})