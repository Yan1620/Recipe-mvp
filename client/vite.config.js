import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Все запросы на /api пересылаются на наш сервер (порт 3001)
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': 'http://localhost:3001',
    },
  },
});
