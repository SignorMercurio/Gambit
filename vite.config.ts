import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

declare const process: { env: { PORT?: string } };

export default defineConfig({
  plugins: [react()],
  server: {
    port: Number(process.env.PORT) || 5173,
    strictPort: Boolean(process.env.PORT),
  },
});
