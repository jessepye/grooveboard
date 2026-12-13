// Bundles each Lambda function into one ES module under dist/<name>/index.mjs, which is
// what the SAM template points at (infra/template.yaml). The AWS SDK is bundled too, so
// the code runs against the SDK version it was tested with, not whatever Lambda has.

import { build } from 'esbuild'
import { rm } from 'node:fs/promises'

const functions = {
  realtime: 'src/realtime/lambda.ts',
  cleanup: 'src/cleanup/lambda.ts',
  breaker: 'src/breaker/lambda.ts',
  account: 'src/account/lambda.ts',
  signup: 'src/signup/lambda.ts',
}

await rm('dist', { recursive: true, force: true })
await Promise.all(Object.entries(functions).map(([name, entry]) => build({
  entryPoints: [entry],
  outfile: `dist/${name}/index.mjs`,
  bundle: true,
  platform: 'node',
  target: 'node24', // the Lambda runtime in infra/template.yaml
  format: 'esm',
  minify: true,
  sourcemap: true, // index.mjs.map, read when NODE_OPTIONS has --enable-source-maps
  legalComments: 'none',
  // Some dependencies still call require(); give the ES module one.
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  logLevel: 'warning',
})))
console.log(`built ${Object.keys(functions).join(', ')} into backend/dist/`)
