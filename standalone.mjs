// Inline the same production output for local use without a web server.
import { readFileSync as read, writeFileSync, readdirSync } from 'node:fs'
const files = readdirSync('dist/assets')
const asset = (name) => read('dist/assets/' + name)
let js = asset(files.find((n) => n.startsWith('index-') && n.endsWith('.js'))).toString()
for (const file of files.filter((n) => /^(physx|reduce-)/.test(n))) {
  const type = file.endsWith('wasm') ? 'application/wasm' : 'text/javascript'
  const key = JSON.stringify(file)
  if (!js.includes(key)) throw Error('Unexpected asset reference for ' + file)
  js = js.replace(
    key,
    () =>
      `URL.createObjectURL(new Blob([Uint8Array.from(atob("${asset(file).toString('base64')}"),c=>c.charCodeAt(0))],{type:"${type}"}))`,
  )
}
// Vite emits an IIFE. Local-file module workers reject opaque blob origins in Chromium.
js = js.replace('import.meta.url),{type:"module"})', 'import.meta.url),{type:"classic"})')
if (!js.includes('{type:"classic"}')) throw Error('Worker packaging changed')
const css = asset(files.find((n) => n.endsWith('.css')))
const html = read('dist/index.html', 'utf8')
  .replace(/<script type="module".*?<\/script>/, '')
  .replace(/<link rel="stylesheet"[^>]+>/, () => '<style>' + css + '</style>')
  .replace(
    '</body>',
    () => '<script type="module">' + js.replace(/<\/script/gi, '<\\/script') + '</script></body>',
  )
writeFileSync(
  'dist/GameReadyArt.html',
  html + '\n<!--\n' + read('LICENSE') + '\n' + read('dist/THIRD_PARTY.txt') + '\n-->',
)
