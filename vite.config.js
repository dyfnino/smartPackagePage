import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
/** demo-package 落盘目录：OBS 未上传时用本地 jpg 兜底 */
const LOCAL_XRAY_DIR = path.resolve(__dirname, '../backend/.data')

function localXrayPlugin() {
  return {
    name: 'local-xray-static',
    configureServer(server) {
      server.middlewares.use('/local-xray', (req, res, next) => {
        try {
          const raw = decodeURIComponent(String(req.url || '').split('?')[0] || '')
          const name = path.basename(raw.replace(/\\/g, '/'))
          if (!name || !/^[\w.\-]+\.(jpg|jpeg|png|webp)$/i.test(name)) {
            res.statusCode = 404
            res.end('not found')
            return
          }
          const file = path.resolve(LOCAL_XRAY_DIR, name)
          if (!file.startsWith(LOCAL_XRAY_DIR) || !fs.existsSync(file)) {
            res.statusCode = 404
            res.end('not found')
            return
          }
          const ext = path.extname(name).toLowerCase()
          const type = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg'
          res.setHeader('Content-Type', type)
          res.setHeader('Cache-Control', 'no-cache')
          fs.createReadStream(file).pipe(res)
        } catch (e) {
          next(e)
        }
      })
    },
  }
}

export default defineConfig({
  plugins: [vue(), localXrayPlugin()],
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
        rewrite: p => p.replace(/^\/obs-media/, ''),
        secure: true,
        headers: { Referer: '' },
      },
      '/manifest-remote': {
        target: process.env.VITE_MANIFEST_PROXY_TARGET || process.env.VITE_OBS_PROXY_TARGET
          || 'https://backup0527.obs.cn-east-3.myhuaweicloud.com',
        changeOrigin: true,
        rewrite: p => p.replace(/^\/manifest-remote/, ''),
        secure: true,
        headers: { Referer: '' },
      },
    },
  },
  build: { outDir: 'dist', sourcemap: false },
})
