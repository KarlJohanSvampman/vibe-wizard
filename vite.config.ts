import { iwsdkDev } from '@iwsdk/vite-plugin-dev';
import { defineConfig } from 'vite';

export default defineConfig({
  // In browser-only mode keep IWSDK's Playwright workspace headless so it
  // cannot open its separate desktop window. The startup script opens Chrome.
  plugins: [
    iwsdkDev(
      process.env.VIBE_WIZARD_BROWSER_ONLY === '1'
        ? { ai: { mode: 'agent' } }
        : {},
    ),
  ],
  server: {
    host: '0.0.0.0',
    port: 8081,
    open: false,
    // Keep the browser on one origin (including HTTPS Quest sessions). The
    // local gateway retains its loopback-only bind and its provider secret.
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8787',
        changeOrigin: false,
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
    target: 'esnext',
    rollupOptions: { input: './index.html' },
  },
  esbuild: { target: 'esnext' },
  resolve: {
    dedupe: ['three', '@pmndrs/uikit', '@pmndrs/uikit-horizon', '@pmndrs/uikit-lucide'],
  },
  optimizeDeps: {
    exclude: ['@babylonjs/havok'],
    include: ['three', '@pmndrs/uikit', '@pmndrs/uikit-horizon', '@pmndrs/uikit-lucide', '@drawcall/uikitml'],
    esbuildOptions: { target: 'esnext' },
  },
  publicDir: 'public',
  base: './',
});
