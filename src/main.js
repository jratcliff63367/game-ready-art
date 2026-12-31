import * as T from 'three'
import {
  createIcons,
  FolderOpen,
  Download,
  Play,
  RotateCcw,
  HardDrive,
  Orbit,
  Box,
  Triangle,
  Layers,
  ArrowDownToLine,
  Scan,
} from 'lucide'
import { studio } from './studio.js'
import { physics } from './physics.js'
import { patterns, noise, configure, resized } from './detail.js'
import { load, save, simplify } from './asset.js'

const $ = (id) => document.getElementById(id),
  all = (s) => [...document.querySelectorAll(s)]
const num = (id) => Number($(id).value),
  fmt = (n) => n.toLocaleString('en-US')
createIcons({
  icons: {
    FolderOpen,
    Download,
    Play,
    RotateCcw,
    HardDrive,
    Orbit,
    Box,
    Triangle,
    Layers,
    ArrowDownToLine,
    Scan,
  },
})
const {
  renderer,
  controls,
  canvas,
  camera,
  body,
  model,
  floor,
  grid,
  shadow,
  fit,
  frame,
  invalidate,
  draw,
} = studio($('stage'))
let levels = [],
  source = [],
  index = 0,
  mode = 'model',
  busy = false,
  grounded = false,
  fileName = ''
let sim,
  hull,
  solid,
  depth,
  lines,
  running = false,
  dragging = false,
  noticeTimer,
  comparing = false
let pattern = patterns[0],
  maps = new Map(),
  uniforms = { grain: { value: null }, tile: { value: 8 }, gain: { value: 0 } }
const tri = (meshes) => meshes.reduce((s, m) => s + m.geometry.index.count / 3, 0)
function notify(message) {
  clearTimeout(noticeTimer)
  $('notice').textContent = message
  noticeTimer = setTimeout(() => ($('notice').textContent = ''), 4600)
}

async function task(message, fn) {
  if (busy) return
  busy = true
  $('state').textContent = message
  $('panels').inert = true
  for (const b of all('header button,.top button,.bottom button')) b.disabled = true
  await new Promise((r) => setTimeout(r, 20))
  try {
    await fn()
  } catch (e) {
    console.error(e)
    notify(e.message || 'Operation failed')
  } finally {
    busy = false
    $('panels').inert = false
    for (const b of all('header button,.top button,.bottom button')) b.disabled = false
    $('state').textContent = running ? 'Simulating' : 'Ready'
    invalidate()
  }
}
function tab(id) {
  for (const b of all('[data-tab]')) {
    const selected = b.dataset.tab === id
    b.classList.toggle('active', selected)
    $(b.dataset.tab).hidden = !selected
  }
  $('panels').scrollTop = 0
}
for (const b of all('[data-tab]')) b.onclick = () => tab(b.dataset.tab)
tab('scene')

function choose(name, bitmap) {
  pattern = name
  const c = bitmap ? document.createElement('canvas') : noise(name)
  if (bitmap) {
    c.width = bitmap.width
    c.height = bitmap.height
    c.getContext('2d').drawImage(bitmap, 0, 0)
    bitmap.close()
  }
  const texture = new T.CanvasTexture(c)
  texture.flipY = false
  texture.wrapS = texture.wrapT = T.RepeatWrapping
  texture.anisotropy = 4
  uniforms.grain.value?.dispose()
  uniforms.grain.value = texture
  for (const b of all('#swatches button')) b.classList.toggle('active', b.textContent === name)
  sliders()
}
for (const name of patterns) {
  const b = document.createElement('button')
  b.append(noise(name, 256), name)
  b.onclick = () => {
    $('detail').checked = true
    choose(name)
  }
  $('swatches').append(b)
}
function sliders() {
  for (const output of all('output')) {
    const id = output.getAttribute('for')
    output.value = $(id).value + ({ density: '%', ratio: '%', tile: '×' }[id] || '')
  }
  uniforms.tile.value = num('tile')
  uniforms.gain.value = $('detail').checked && !comparing ? num('gain') : 0
  renderer.toneMappingExposure = num('exposure')
  $('target').textContent = fmt(Math.round((tri(source) * num('density')) / 100))
  floor.visible = $('ground').checked
  grid.visible = $('grid').checked
  shadow.visible = $('shadow').checked
  invalidate()
}
for (const i of all('input[type=range],input[type=checkbox]')) i.oninput = sliders

function materials(resize = false) {
  for (const [mat, pair] of maps) {
    if (resize) {
      if (pair.current !== pair.original) pair.current.dispose()
      pair.current = resized(pair.original, num('res'))
    }
    mat.map = comparing ? pair.original : pair.current
  }
  const image = maps.keys().next().value?.map?.image
  const ctx = $('base').querySelector('canvas').getContext('2d')
  ctx.clearRect(0, 0, 58, 58)
  if (image) ctx.drawImage(image, 0, 0, 58, 58)
  $('mapname').textContent = maps.size
    ? maps.size === 1
      ? 'Base color'
      : 'Base color · ' + maps.size + ' materials'
    : 'No color map'
  $('texinfo').textContent = image ? image.width + ' × ' + image.height + ' px' : 'Material color only'
  sliders()
}
$('res').onchange = () => materials(true)
$('compare').onpointerdown = (e) => {
  $('compare').setPointerCapture(e.pointerId)
  comparing = true
  materials()
}
$('compare').onlostpointercapture = () => {
  comparing = false
  materials()
}

function stats() {
  const meshes = levels[index]
  const vertices = meshes.reduce((s, m) => s + m.geometry.attributes.position.count, 0)
  $('stats').textContent =
    'LOD ' + index + '　·　' + fmt(tri(meshes)) + ' tris　·　' + fmt(vertices) + ' vertices'
  $('original').textContent = fmt(tri(source))
  $('lods').replaceChildren()
  levels.forEach((level, i) => {
    const b = document.createElement('button')
    b.innerHTML = '<span>LOD ' + i + '</span><b>' + fmt(tri(level)) + '</b>'
    b.classList.toggle('active', i === index)
    b.onclick = () => preview(i)
    $('lods').append(b)
  })
}
// Only preview objects use inspection materials. Export and reduction always
// see the authored meshes, even when the active LOD is being inspected.
const clay = new T.MeshStandardMaterial({ color: 0xbfc1c6, roughness: 0.84, side: T.DoubleSide })
const wire = new T.MeshBasicMaterial({ color: 0xfff4ce, wireframe: true, toneMapped: false })

function show(next) {
  mode = next
  model.visible = mode !== 'hull'
  for (const [i, mesh] of model.children.entries()) {
    mesh.material = mode === 'wire' ? wire : mode === 'clay' ? clay : levels[index][i].material
  }
  if (solid) {
    solid.visible = mode === 'hull'
    depth.visible = lines.visible = mode === 'both'
  }
  for (const b of all('[data-mode]')) b.classList.toggle('active', b.dataset.mode === mode)
  $('display').value = mode === 'wire' || mode === 'clay' ? 'model' : mode
  invalidate()
}
function preview(i) {
  index = i
  model.clear()
  for (const m of levels[i]) {
    const previewMesh = new T.Mesh(m.geometry, m.material)
    previewMesh.castShadow = true
    model.add(previewMesh)
  }
  stats()
  show(mode)
}

function reset() {
  canvas.style.cursor = ''
  dragging = false
  controls.enabled = true
  sim?.stop()
  running = false
  body.position.set(0, 0, 0)
  body.quaternion.identity()
  $('simulate').textContent = 'Start simulation'
  $('play').classList.remove('running')
  $('play').querySelector('span').textContent = 'Simulate'
  $('hint').textContent = 'Left drag to orbit　·　Scroll to zoom　·　Middle drag to pan'
  $('mass').disabled = false
  if (!busy) $('state').textContent = 'Ready'
  invalidate()
}
function clearHull() {
  reset()
  sim?.clear()
  if (solid) {
    body.remove(solid, depth, lines)
    depth.material.dispose()
    solid.geometry.dispose()
    solid.material.dispose()
    lines.material.dispose()
    solid = depth = lines = hull = null
  }
  $('hcount').textContent = 0
  $('htris').textContent = '—'
  show('model')
}
function setHull(data) {
  hull = data
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(hull.vertices, 3))
  g.setIndex(hull.indices)
  solid = new T.Mesh(g, new T.MeshStandardMaterial({ color: 0x60a8a1, flatShading: true, roughness: 0.55 }))
  solid.castShadow = true
  lines = new T.Mesh(
    g,
    new T.MeshBasicMaterial({
      wireframe: true,
      color: 0xc0ff88,
      depthTest: true,
      depthWrite: false,
      toneMapped: false,
    }),
  )
  lines.renderOrder = 2
  depth = new T.Mesh(
    g,
    new T.MeshBasicMaterial({
      colorWrite: false,
      polygonOffset: true,
      polygonOffsetUnits: 4,
      polygonOffsetFactor: 1,
    }),
  )
  depth.renderOrder = 1
  body.add(solid, depth, lines)
  $('hcount').textContent = '1'
  $('htris').textContent = fmt(hull.indices.length / 3)
  show(mode)
}
function points() {
  const count = levels[0].reduce((n, m) => n + m.geometry.attributes.position.count, 0)
  const pts = new Float32Array(count * 3)
  model.updateMatrix()
  let offset = 0
  for (const m of levels[0]) {
    const a = m.geometry.attributes.position.clone().applyMatrix4(model.matrix)
    pts.set(a.array, offset)
    offset += a.array.length
  }
  return pts
}
function orient() {
  clearHull()
  const [sign, axis] = $('up').value
  const up = new T.Vector3().setComponent('XYZ'.indexOf(axis), sign === '+' ? 1 : -1)
  model.quaternion.setFromUnitVectors(up, new T.Vector3(0, 1, 0))
  model.position.y = 0
  const box = new T.Box3().setFromArray(points())
  if (grounded) {
    model.position.y = -box.min.y
    box.translate(model.position)
  }
  const size = box.getSize(new T.Vector3())
  $('size').replaceChildren(
    ...size.toArray().map((v, i) => {
      const el = document.createElement('span')
      el.textContent = 'XYZ'[i] + '  ' + v.toFixed(3)
      return el
    }),
  )
  fit(box)
}
$('up').onchange = orient
$('groundOrigin').onclick = () => {
  grounded = true
  orient()
  notify('Base aligned to Y = 0')
}
$('frame').onclick = frame
window.onkeydown = (e) => {
  if (e.key.toLowerCase() === 'f' && e.target === document.body) frame()
}

let cooked = false
async function ensureHull() {
  if (hull && cooked) return
  sim = await physics()
  const data = sim.cook(points())
  if (hull) {
    body.remove(solid, depth, lines)
    depth.material.dispose()
    solid.geometry.dispose()
    solid.material.dispose()
    lines.material.dispose()
  }
  setHull(data)
  cooked = true
}
function view(next) {
  if ((next === 'both' || next === 'hull') && !hull)
    return task('Cooking hull…', async () => {
      await ensureHull()
      show(next)
    })
  show(next)
}
for (const b of all('[data-mode]')) b.onclick = () => view(b.dataset.mode)
$('display').onchange = () => view($('display').value)
$('cook').onclick = () =>
  task('Cooking hull…', async () => {
    clearHull()
    await ensureHull()
    show('both')
  })
function mass() {
  if (!$('mass').value || !$('mass').checkValidity()) throw Error('Enter a mass from 0.1 to 10,000 kg.')
  return num('mass')
}
let previous = 0,
  acc = 0
$('reset').onclick = reset
$('play').onclick = $('simulate').onclick = () => {
  if (running) return reset()
  task('Starting PhysX…', async () => {
    const kg = mass()
    await ensureHull()
    sim.start(floor.position.y, kg)
    running = true
    acc = 0
    previous = performance.now()
    $('simulate').textContent = 'Stop simulation'
    $('play').classList.add('running')
    $('play').querySelector('span').textContent = 'Stop'
    $('mass').disabled = true
    $('hint').textContent = 'Right drag to pull　·　Release to drop　·　Left drag to orbit'
  })
}
const ray = new T.Raycaster(),
  plane = new T.Plane(),
  hit = new T.Vector3()
function pointer(e) {
  const r = canvas.getBoundingClientRect()
  ray.setFromCamera(
    { x: (2 * (e.clientX - r.left)) / r.width - 1, y: 1 - (2 * (e.clientY - r.top)) / r.height },
    camera,
  )
}
canvas.oncontextmenu = (e) => e.preventDefault()
canvas.addEventListener(
  'pointerdown',
  (e) => {
    if (e.button !== 2 || !running) return
    e.stopImmediatePropagation()
    pointer(e)
    const pick = ray.intersectObject(solid, false)[0]
    if (!pick) return
    plane.setFromNormalAndCoplanarPoint(camera.getWorldDirection(new T.Vector3()), pick.point)
    sim.grab(pick.point, body.worldToLocal(pick.point.clone()))
    controls.enabled = false
    canvas.style.cursor = 'grabbing'
    dragging = true
    canvas.setPointerCapture(e.pointerId)
  },
  true,
)
canvas.onpointermove = (e) => {
  if (!dragging) return
  pointer(e)
  if (ray.ray.intersectPlane(plane, hit)) sim.move(hit)
}
function release() {
  if (dragging) {
    sim.release()
    canvas.style.cursor = ''
    dragging = false
    controls.enabled = true
  }
}
canvas.onlostpointercapture = canvas.onpointerup = canvas.onpointercancel = window.onblur = release
function animate(t) {
  if (running && !busy && !sim.sleeping()) {
    acc += Math.min(0.1, Math.max(0, (t - previous) / 1000))
    previous = t
    while (acc >= 1 / 60) {
      sim.step(1 / 60, body)
      acc -= 1 / 60
    }
    invalidate()
  }
  draw()
  requestAnimationFrame(animate)
}

function disposeLevels(keep) {
  for (const level of levels) if (level !== keep) for (const m of level) m.geometry.dispose()
}
function install(asset, name) {
  reset()
  const textures = new Set()
  for (const m of new Set([...levels.flat(), ...source].map((o) => o.material))) {
    for (const t of Object.values(m)) if (t?.isTexture) textures.add(t)
    m.dispose()
  }
  for (const { original } of maps.values()) textures.add(original)
  for (const t of textures) {
    t.dispose()
    t.image?.close?.()
  }
  if (!levels.includes(source)) for (const m of source) m.geometry.dispose()
  disposeLevels()
  levels = asset.levels
  source = levels[0]
  fileName = name
  $('name').textContent = name
  maps.clear()
  const res = $('res')
  res.length = 1
  let max = 0
  for (const m of new Set(levels.flat().map((o) => o.material))) {
    configure(m, uniforms)
    if (m.map) {
      maps.set(m, { original: m.map, current: m.map })
      max = Math.max(max, m.map.image.width, m.map.image.height)
    }
  }
  for (const n of [4096, 2048, 1024, 512, 256, 128, 64]) if (n < max) res.add(new Option(n + ' px', n))
  res.disabled = !max
  res.value = '0'
  $('density').value = 100
  $('levels').value = levels.length - 1
  $('up').value = '+Y'
  grounded = false
  const d = asset.meta?.detail,
    p = asset.meta?.physics
  $('detail').checked = !!d
  $('tile').value = d?.tile ?? 8
  $('gain').value = d?.gain ?? 0.035
  $('mass').value = p?.mass ?? 5
  choose(d?.name || patterns[0], d?.bitmap)
  materials()
  preview(0)
  orient()
  cooked = false
  const h = p?.shapes?.[0]
  if (
    h?.type === 'convex' &&
    Array.isArray(h.vertices) &&
    Array.isArray(h.indices) &&
    h.vertices.length <= 765 &&
    h.vertices.every(Number.isFinite) &&
    h.indices.every((i) => Number.isInteger(i) && i >= 0 && i < h.vertices.length / 3)
  )
    setHull(h)
}
function open(file) {
  if (!file) return
  task('Reading model…', async () => {
    install(await load(await file.arrayBuffer()), file.name)
    tab('scene')
  })
}
$('open').onclick = () => $('file').click()
$('file').onchange = (e) => {
  open(e.target.files[0])
  e.target.value = ''
}
window.ondragover = (e) => {
  e.preventDefault()
  $('drop').classList.add('visible')
}
window.ondragleave = (e) => {
  if (!e.relatedTarget) $('drop').classList.remove('visible')
}
window.ondrop = (e) => {
  e.preventDefault()
  $('drop').classList.remove('visible')
  open(e.dataTransfer.files[0])
}

$('build').onclick = () =>
  task('Building levels…', async () => {
    reset()
    const targets = Array.from(
      { length: num('levels') + 1 },
      (_, i) => (num('density') / 100) * (num('ratio') / 100) ** i,
    )
    const next = await simplify(source, targets)
    disposeLevels(source)
    levels = next
    preview(0)
    orient()
    notify('Built ' + levels.length + ' level' + (levels.length === 1 ? '' : 's'))
  })

$('save').onclick = () =>
  task('Packing GLB…', async () => {
    const kg = mass()
    await ensureHull()
    model.updateMatrix()
    const detail = $('detail').checked
      ? { name: pattern, canvas: uniforms.grain.value.image, tile: num('tile'), gain: num('gain') }
      : null
    const data = await save(levels, model.matrix, detail, hull, kg)
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([data], { type: 'model/gltf-binary' }))
    a.download = fileName.replace(/\.glb$/i, '') + '-ready.glb'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 30000)
    notify('Exported ' + (data.byteLength / 1048576).toFixed(2) + ' MB')
  })

// A locally generated calibration mesh keeps the empty studio usable offline.
const sample = new T.TorusKnotGeometry(0.32, 0.108, 320, 48)
sample.rotateX(0.3)
const paint = document.createElement('canvas')
paint.width = paint.height = 1024
const ctx = paint.getContext('2d')
ctx.fillStyle = '#aa7342'
ctx.fillRect(0, 0, 1024, 1024)
for (let i = 0; i < 1024; i += 64) {
  ctx.fillStyle = '#27323d'
  ctx.fillRect(i, 0, 34, 1024)
  ctx.fillStyle = '#efce88'
  ctx.fillRect(i + 38, 0, 5, 1024)
}
const tex = new T.CanvasTexture(paint)
tex.colorSpace = T.SRGBColorSpace
tex.flipY = false
install(
  {
    levels: [
      [new T.Mesh(sample, new T.MeshStandardMaterial({ map: tex, metalness: 0.68, roughness: 0.34 }))],
    ],
  },
  'Studio sample',
)
notify('Drop a GLB here or choose Open GLB')
requestAnimationFrame(animate)
