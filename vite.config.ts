import { defineConfig } from 'vite';
import { validateEnvironment } from './src/lib/environment.ts';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react(), {
    name: 'klick-environment-check',
    async configResolved(config) {
      const { profile } = await validateEnvironment(config.env, !config.isProduction);
      if ((config.mode === 'staging') !== (profile === 'staging')) {
        throw new Error('Staging requires both the staging build and a reviewed staging profile.');
      }
    },
  }],
  build: { chunkSizeWarningLimit: 700 },
});
