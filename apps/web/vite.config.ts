import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { pwaPreloadPlugin } from './sw-preload';

export default defineConfig({
  plugins: [react(), tailwindcss(), pwaPreloadPlugin()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:4000',
        changeOrigin: true,
      },
      // Reserved for Day 2 real-time WebSocket broadcasts
      '/ws': {
        target: 'ws://127.0.0.1:4000',
        ws: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (
            id.includes('/node_modules/react/') ||
            id.includes('/node_modules/react-dom/') ||
            id.includes('/node_modules/react-router') ||
            id.includes('/node_modules/scheduler/')
          ) {
            return 'react-vendor';
          }
          // Three ships its math/scene graph and WebGL renderer separately.
          // Addons (OrbitControls) import both, so keep them with the canvas.
          if (id.endsWith('/three/build/three.core.js')) return 'three-core';
          if (id.endsWith('/three/build/three.module.js')) return 'three-webgl';
          if (
            id.includes('/node_modules/@react-three/fiber/') ||
            id.includes('/node_modules/react-reconciler/') ||
            id.includes('/node_modules/its-fine/') ||
            id.includes('/node_modules/zustand/') ||
            id.includes('/node_modules/suspend-react/')
          ) {
            return 'r3f-runtime';
          }
          return undefined;
        },
      },
    },
  },
});
