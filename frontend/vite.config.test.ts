import { describe, it, expect } from 'vitest';
import viteConfig from './vite.config.ts';

/**
 * Incident Commander runs as a single Node.js + Express server (`server.ts`)
 * on port 3000 that mounts Vite middlewares in development and serves `/api/*`,
 * `/health`, `/ready`, and authenticated WebSocket upgrades on the same origin.
 */
describe('vite config for integrated Express runtime', () => {
  it('binds the dev server to port 3000 on all interfaces', () => {
    expect(viteConfig.server?.port).toBe(3000);
    expect(viteConfig.server?.host).toBe('0.0.0.0');
  });

  it('disables Vite HMR websocket to avoid colliding with the incident event stream', () => {
    expect(viteConfig.server?.hmr).toBe(false);
    expect(viteConfig.server?.ws).toBe(false);
  });

  it('outputs production builds to the repository root dist directory', () => {
    expect(viteConfig.build?.outDir?.replace(/\\/g, '/')).toMatch(/\/dist$/);
    expect(viteConfig.build?.emptyOutDir).toBe(true);
  });

  it('splits heavy vendor bundles via manualChunks', () => {
    const output = viteConfig.build?.rollupOptions?.output;
    const manualChunks = Array.isArray(output) ? output[0]?.manualChunks : output?.manualChunks;
    expect(typeof manualChunks).toBe('function');
    if (typeof manualChunks === 'function') {
      const dummy = { getModuleIds: () => [], getModuleInfo: () => null };
      expect(manualChunks('/node_modules/recharts/es6/index.js', dummy)).toBe('charts-vendor');
      expect(manualChunks('/node_modules/framer-motion/dist/index.mjs', dummy)).toBe('motion-vendor');
      expect(manualChunks('/node_modules/firebase/auth/index.js', dummy)).toBe('firebase-vendor');
      expect(manualChunks('/node_modules/react-dom/index.js', dummy)).toBe('react-vendor');
    }
  });
});
