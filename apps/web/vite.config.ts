import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 4173,
    strictPort: true,
    proxy: {
      // Hard-coded loopback: another local app (Excalidraw) squats on
      // `localhost` via IPv6 ::1 on Windows, so a host-resolved target is
      // ambiguous. 127.0.0.1 pins the real API.
      '/api': 'http://127.0.0.1:4001',
    },
  },
});
