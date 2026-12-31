import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const dir = mkdtempSync(join(tmpdir(), 'art-'))
const browser = await chromium.launch({
  executablePath: process.env.CHROME,
  args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'],
})
try {
  const page = await browser.newPage({ viewport: { width: 960, height: 670 } })
  page.setDefaultTimeout(180000)
  const errors = []
  page.on('pageerror', (e) => {
    console.error(e)
    errors.push(e.message)
  })
  page.on('console', (m) => {
    if (m.type() === 'error') {
      console.log(m.text())
      errors.push(m.text())
    }
  })
  const click = (s) => page.evaluate((q) => document.querySelector(q).click(), s)
  const ready = () => page.waitForFunction(() => !document.querySelector('#save').disabled)
  await page.goto(pathToFileURL(resolve('dist/GameReadyArt.html')).href)
  await page.waitForSelector('#stage > canvas')
  if (process.argv[2]) {
    await page.locator('#file').setInputFiles(process.argv[2])
    await ready()
  }
  console.log('Opened', await page.locator('#stats').textContent())
  await page.selectOption('#up', '+Z')
  await click('#groundOrigin')
  await click('[data-tab=materials]')
  await page.selectOption('#res', '512')
  await click('#detail')
  await click('[data-tab=mesh]')
  await page.locator('#density').fill('30')
  await page.selectOption('#levels', '2')
  await click('#build')
  await ready()
  assert.equal(await page.locator('#lods button').count(), 3)
  await click('[data-mode=clay]')
  await click('#lods button:last-child')
  assert(await page.locator('[data-mode=clay]').evaluate(b => b.classList.contains('active')))
  await click('[data-mode=wire]')
  assert(await page.locator('[data-mode=wire]').evaluate(b => b.classList.contains('active')))
  await click('[data-tab=physics]')
  await click('#cook')
  await ready()
  console.log('Cooked', await page.locator('#htris').textContent())
  assert.equal(await page.locator('#hcount').textContent(), '1')
  await click('[data-mode=hull]')
  await click('#play')
  await ready()
  assert.equal(await page.locator('#state').textContent(), 'Simulating')
  const box = await page.locator('#stage > canvas').boundingBox()
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down({ button: 'right' })
  assert.equal(await page.locator('#stage > canvas').evaluate((c) => c.style.cursor), 'grabbing')
  await page.mouse.move(x + 45, y - 105, { steps: 3 })
  await page.waitForTimeout(500)
  await page.mouse.up({ button: 'right' })
  await click('#reset')
  const path = join(dir, 'roundtrip.glb')
  await click('[data-mode=wire]')
  const dl = page.waitForEvent('download')
  await click('#save')
  await (await dl).saveAs(path)
  const raw = readFileSync(path)
  const gltf = JSON.parse(raw.subarray(20, 20 + raw.readUInt32LE(12)))
  const meta = gltf.extras.gameReadyArt,
    h = meta.physics.shapes[0]
  assert.equal(meta.detail.name, 'Brushed')
  assert.equal(gltf.images[meta.detail.image].mimeType, 'image/png')
  const noise = gltf.bufferViews[gltf.images[meta.detail.image].bufferView]
  const png = 28 + raw.readUInt32LE(12) + noise.byteOffset
  assert.equal(raw.readUInt32BE(png + 16), 2048)
  assert.equal(raw[png + 25], 0, 'single-channel PNG')
  assert(h.indices.length > 0 && h.indices.every((i) => i >= 0 && i < h.vertices.length / 3))
  assert(Math.abs(Math.min(...h.vertices.filter((v, i) => i % 3 === 1))) < 0.05)
  const root = gltf.nodes[gltf.scenes[0].nodes[0]]
  assert.equal(root.extensions.MSFT_lod.ids.length, 2)
  assert.equal(gltf.scenes[0].nodes.length, 1)
  const counts = gltf.meshes.map((m) => gltf.accessors[m.primitives[0].indices].count / 3)
  console.log('Exported', counts, raw.length, 'bytes')
  assert(counts[0] > counts[1] && counts[1] >= counts[2])
  await page.locator('#file').setInputFiles(path)
  await ready()
  assert.equal(await page.locator('#name').textContent(), 'roundtrip.glb')
  assert.equal(await page.locator('#lods button').count(), 3)
  assert.equal(await page.locator('#detail').isChecked(), true)
  assert.equal(await page.locator('#hcount').textContent(), '1')
  assert.match(await page.locator('#texinfo').textContent(), /512/)
  assert.deepEqual(errors, [])
  console.log('Round trip passed')
} finally {
  await browser.close()
  rmSync(dir, { recursive: true, force: true })
}
