import { rememberImages, reuseImages, grayPng } from './images.js'
import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
import { MeshoptDecoder } from 'meshoptimizer'

const align = (n) => Math.ceil(n / 4) * 4
function unpack(buffer) {
  const dv = new DataView(buffer)
  if (dv.getUint32(0, true) !== 0x46546c67 || dv.getUint32(4, true) !== 2)
    throw Error('Choose a binary glTF 2.0 file.')
  const len = dv.getUint32(12, true)
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, len)))
  const bin = new Uint8Array(buffer, 28 + len, dv.getUint32(20 + len, true))
  return { json, bin }
}

function pack(json, bin, extra = new Uint8Array()) {
  const size = align(bin.length) + align(extra.length)
  json.buffers[0].byteLength = size
  const text = new TextEncoder().encode(JSON.stringify(json))
  const n = align(text.length),
    out = new Uint8Array(28 + n + size),
    dv = new DataView(out.buffer)
  const write = (offset, ...values) => values.forEach((v, i) => dv.setUint32(offset + i * 4, v, true))
  write(0, 0x46546c67, 2, out.length, n, 0x4e4f534a)
  out.fill(32, 20, 20 + n)
  out.set(text, 20)
  write(20 + n, size, 0x004e4942)
  out.set(bin, 28 + n)
  out.set(extra, 28 + n + align(bin.length))
  return out.buffer
}

// Flatten static node transforms before reduction. Keep each material primitive separate.
function flatten(root) {
  const meshes = []
  root.updateMatrixWorld(true)
  root.traverse((obj) => {
    if (!obj.isMesh) return
    if (
      obj.isSkinnedMesh ||
      obj.isInstancedMesh ||
      obj.morphTargetInfluences ||
      Array.isArray(obj.material)
    )
      throw Error('This version accepts static, non-instanced triangle meshes.')
    const g = obj.geometry.clone()
    for (const [key, a] of Object.entries(g.attributes)) {
      if (a.isInterleavedBufferAttribute) g.setAttribute(key, a.clone())
    }
    g.applyMatrix4(obj.matrixWorld)
    if (!g.index) g.setIndex(Array.from({ length: g.attributes.position.count }, (_, i) => i))
    if (obj.matrixWorld.determinant() < 0) {
      const a = g.index.array
      for (let i = 0; i < a.length; i += 3) [a[i], a[i + 2]] = [a[i + 2], a[i]]
      const tan = g.attributes.tangent
      if (tan) for (let i = 0; i < tan.count; i++) tan.setW(i, -tan.getW(i))
    }
    if (!g.attributes.normal) g.computeVertexNormals()
    meshes.push(new T.Mesh(g, obj.material))
  })
  if (!meshes.length) throw Error('No triangle meshes found.')
  return meshes
}

export async function load(buffer) {
  const { json, bin } = unpack(buffer)
  if (
    json.animations?.length ||
    json.skins?.length ||
    json.meshes?.some((m) => m.primitives.some((p) => p.mode != null && p.mode !== 4))
  )
    throw Error('Only static triangle GLBs are supported at this stage.')
  const meta = json.extras?.gameReadyArt
  const manager = new T.LoadingManager()
  manager.setURLModifier((url) => {
    if (!/^(blob:|data:)/.test(url)) throw Error('Embed all resources in the GLB.')
    return url
  })
  const loader = new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder)
  const root = json.scenes[json.scene || 0].nodes
  if (meta?.version === 1) {
    const ids = json.nodes[root[0]].extensions?.MSFT_lod?.ids ?? []
    root.push(...ids)
    buffer = pack(json, bin)
  }
  const gltf = await loader.parseAsync(buffer, '')
  rememberImages(gltf, json, bin)
  if (meta?.version !== 1) return { levels: [flatten(gltf.scene)] }
  const levels = gltf.scene.children.map(flatten)
  const d = meta.detail
  if (d) {
    const b = json.bufferViews[json.images[d.image].bufferView]
    d.bitmap = await createImageBitmap(
      new Blob([bin.slice(b.byteOffset, b.byteOffset + b.byteLength)], { type: 'image/png' }),
    )
  }
  return { levels, meta }
}

export async function save(levels, matrix, detail, hull, mass) {
  const scene = new T.Scene()
  levels.forEach((level, i) => {
    const node = new T.Group()
    node.name = 'Model_LOD' + i
    node.applyMatrix4(matrix)
    level.forEach((m, j) => {
      const child = new T.Mesh(m.geometry, m.material)
      child.name = node.name + '_Part' + j
      node.add(child)
    })
    scene.add(node)
  })
  const { json, bin } = unpack(
    await new GLTFExporter().register(reuseImages).parseAsync(scene, { binary: true }),
  )
  const ids = json.scenes[0].nodes,
    root = json.nodes[ids[0]]
  if (ids.length > 1) {
    root.extensions = { MSFT_lod: { ids: ids.splice(1) } }
    json.extensionsUsed = [...new Set([...(json.extensionsUsed || []), 'MSFT_lod'])]
  }
  const meta = { version: 1, up: '+Y', physics: { mass, shapes: [hull], constraints: [], filters: [] } }
  json.extras = { gameReadyArt: meta }
  let bytes
  if (detail) {
    bytes = await grayPng(detail.canvas)
    const view =
      json.bufferViews.push({ buffer: 0, byteOffset: align(bin.length), byteLength: bytes.length }) - 1
    const image =
      (json.images ??= []).push({ name: detail.name, mimeType: 'image/png', bufferView: view }) - 1
    meta.detail = {
      image,
      name: detail.name,
      tile: detail.tile,
      gain: detail.gain,
      blend: 'add-linear',
      texCoord: 0,
    }
    for (const material of json.materials) {
      material.extras = { ...material.extras, gameReadyArtDetail: meta.detail }
    }
  }
  return pack(json, bin, bytes)
}

export function simplify(source, targets) {
  const worker = new Worker(new URL('./reduce.js', import.meta.url), { type: 'module' })
  const meshes = source.map(({ geometry: g }) => {
    const attributes = {}
    for (const [name, { array, itemSize, normalized }] of Object.entries(g.attributes))
      attributes[name] = { array, itemSize, normalized }
    return { index: new Uint32Array(g.index.array), attributes }
  })
  return new Promise((resolve, reject) => {
    worker.onerror = (e) =>
      reject(Error(e.message || 'The browser blocked the mesh worker. Try a local server.'))
    worker.onmessage = ({ data: { result, error } }) => {
      if (error) return reject(Error(error))
      try {
        resolve(
          result.map((level) =>
            level.map(({ index, attributes }, i) => {
              const g = new T.BufferGeometry()
              g.setIndex(new T.BufferAttribute(index, 1))
              for (const [name, a] of Object.entries(attributes))
                g.setAttribute(name, new T.BufferAttribute(a.array, a.itemSize, a.normalized))
              return new T.Mesh(g, source[i].material)
            }),
          ),
        )
      } catch (e) {
        reject(e)
      }
    }
    worker.postMessage({ meshes, targets })
  }).finally(() => worker.terminate())
}
