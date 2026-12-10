import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    host: true, // 允许局域网访问（0.0.0.0）
    port: 7101,
    proxy: {
      '/api': { target: 'http://localhost:7100', changeOrigin: true },
    },
  },
});
