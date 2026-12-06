import { resolve } from 'node:path';
import { defineConfig } from 'vite';
const developmentApi = process.env.DEV_API_TARGET ?? 'http://127.0.0.1:3000';

export default defineConfig({
  resolve: {
    alias: {
      '@chat/contracts': resolve(__dirname, '../../packages/contracts/src'),
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('framer-motion') || id.includes('/motion/'))
            return 'vendor-motion';
          if (id.includes('lucide-react')) return 'vendor-icons';
          if (
            id.includes('socket.io-client') ||
            id.includes('engine.io-client')
          )
            return 'vendor-realtime';
          if (
            id.includes('/react/') ||
            id.includes('/react-dom/') ||
            id.includes('/scheduler/')
          )
            return 'vendor-react';
          return undefined;
        },
      },
    },
  },
  server: {
    // Avoid Windows resolving `localhost` to IPv6 (::1), which can fail with
    // EACCES on machines where IPv6 loopback binding is restricted.
    host: '127.0.0.1',
    // Port 5173 can fall inside a Windows/Hyper-V reserved port range.
    port: 4173,
    strictPort: true,
    proxy: {
      '/api': { target: developmentApi, changeOrigin: true },
      // Preserve the browser Origin for the gateway's explicit origin check.
      '/socket.io': { target: developmentApi, changeOrigin: false, ws: true },
    },
  },
});
