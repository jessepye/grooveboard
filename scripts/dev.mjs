// npm run dev: the realtime service (port 3001, boards kept in memory) and the
// frontend (Vite, port 5173) together. Ctrl+C stops both.
//
// npm run dev -- --host: the same, reachable from a phone or tablet on the same Wi-Fi
// (Vite prints the address to open; the service already listens on every network).
import { spawn } from 'node:child_process'

const viteArgs = process.argv.slice(2)
const procs = [
  ['service', ['run', 'dev', '-w', '@grooveboard/backend']],
  ['web', ['run', 'dev', '-w', '@grooveboard/frontend', ...(viteArgs.length ? ['--', ...viteArgs] : [])]],
].map(([name, args]) => {
  const child = spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, { stdio: ['inherit', 'pipe', 'pipe'] })
  const prefix = `[${name}] `
  for (const stream of [child.stdout, child.stderr]) {
    let rest = ''
    stream.on('data', chunk => {
      const lines = (rest + chunk).split('\n')
      rest = lines.pop()
      for (const line of lines) process.stdout.write(prefix + line + '\n')
    })
  }
  child.on('exit', code => {
    console.log(`${prefix}exited (${code})`)
    stopAll(code ?? 0)
  })
  return child
})

let stopping = false
function stopAll(code) {
  if (stopping) return
  stopping = true
  for (const p of procs) if (p.exitCode === null) p.kill('SIGTERM')
  setTimeout(() => process.exit(code), 500)
}
process.on('SIGINT', () => stopAll(0))
process.on('SIGTERM', () => stopAll(0))
