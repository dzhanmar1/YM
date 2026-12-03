import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'path';

// @ts-expect-error process is a nodejs global
const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  define: {
    __APP_VERSION__: JSON.stringify('0.2.0'),
  },
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        mini: resolve(__dirname, 'mini.html'),
      },
    },
  },
  server: {
    port: 1421,
    strictPort: true,
    host: host || false,
    proxy: {
      '/api/ym': {
        target: 'https://api.music.yandex.net',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/ym/, ''),
        headers: {
          'User-Agent': 'Yandex-Music-API',
          'X-Yandex-Music-Client': 'YandexMusicAndroid/24022432',
        },
      },
    },
    hmr: host
      ? {
          protocol: 'ws',
          host,
          port: 1422,
        }
      : undefined,
    watch: {
      ignored: ['**/src-tauri/**'],
    },
  },
});
