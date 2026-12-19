import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  server: { port: 5390 },
  preview: { port: 4390 },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2000,
    assetsInlineLimit: 0,
    rollupOptions: {
      output: {
        manualChunks: (id) => (/node_modules\/(three|three-mesh-bvh)\//.test(id) ? 'three' : undefined),
      },
    },
  },
});
