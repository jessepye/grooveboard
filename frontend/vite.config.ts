import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

/** The plain HTML pages around the app (src/site/), by address. Each also needs a line in
 * the CloudFront router (infra/template.yaml) and in public/sitemap.xml. */
export const SITE_PAGES = ['about', 'jamboard-alternative']

const page = (path: string) => fileURLToPath(new URL(path, import.meta.url))

export default defineConfig({
  plugins: [react()],
  server: { port: 5173 },
  build: {
    sourcemap: true,
    rollupOptions: {
      input: {
        app: page('index.html'),
        ...Object.fromEntries(SITE_PAGES.map(p => [p, page(`${p}/index.html`)])),
      },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: './src/test/setup.ts',
  },
})
