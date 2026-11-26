import { defineConfig } from 'vite';

// `npm run build` makes the normal website (dist/). `npm run build:crazygames` sets VITE_TARGET=crazygames
// and makes a separate, self-contained build for CrazyGames (dist-crazygames/): relative paths, the
// CrazyGames SDK script, and the online features pointed at the game server.
const cg = process.env.VITE_TARGET === 'crazygames';

export default defineConfig({
  base: cg ? './' : '/',
  plugins: cg ? [{
    name: 'crazygames-sdk',
    transformIndexHtml: (html: string) => html
      .replace(/<title>[^<]*<\/title>/, '<title>Ridgeline Rally</title>\n  <script src="https://sdk.crazygames.com/crazygames-sdk-v3.js"></script>'),
  }] : [],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:8787',
      '/ws': { target: 'ws://localhost:8787', ws: true },
    },
  },
  build: { chunkSizeWarningLimit: 2000, outDir: cg ? 'dist-crazygames' : 'dist' },
});
