import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

// 前后分离部署：
//   开发：npm run dev（5173），/api 代理到本机 bff（:8080），无跨域问题
//   生产：npm run build → dist/ 任意静态服务器（nginx/cdn）；后端地址用 VITE_API_BASE 环境变量，
//         或反向代理 /api 到 bff（推荐，免 CORS）
export default defineConfig({
  plugins: [vue()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: process.env.VITE_API_BASE || 'http://127.0.0.1:8080',
        changeOrigin: true,
      },
    },
  },
  build: { outDir: 'dist', sourcemap: false },
})
