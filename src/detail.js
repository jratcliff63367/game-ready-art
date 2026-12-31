import * as T from 'three'

export const patterns = ['Brushed', 'Grain', 'Hammered']
export function noise(name, n = 2048) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = n
  const ctx = canvas.getContext('2d'),
    img = ctx.createImageData(n, n)
  let seed = 293
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
  const hammer = name === 'Hammered',
    brushed = name === 'Brushed'
  // Repeat the lattice at both boundaries to avoid seams under UV tiling.
  const w = brushed ? n / 64 : n / 8,
    h = brushed ? n : n / 8
  const field = Float32Array.from({ length: w * h }, random)
  for (let y = 0; y < n; y++) {
    const v = (y * h) / n,
      a = Math.floor(v) * w,
      b = (a + w) % field.length,
      f = v % 1
    for (let x = 0; x < n; x++) {
      const u = (x * w) / n,
        k = Math.floor(u),
        l = (k + 1) % w,
        t = u % 1
      const m =
        (field[a + k] * (1 - t) + field[a + l] * t) * (1 - f) +
        (field[b + k] * (1 - t) + field[b + l] * t) * f
      const g = hammer
        ? Math.abs(m - 0.5) * 2.1 + random() * 0.1
        : brushed
          ? m * 0.81 + random() * 0.19
          : random()
      const j = 4 * (y * n + x)
      img.data[j] = img.data[j + 1] = img.data[j + 2] = 255 * g * g
      img.data[j + 3] = 255
    }
  }
  ctx.putImageData(img, 0, 0)
  return canvas
}

export function configure(material, uniforms) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader =
      'varying vec2 detailUV;\n' +
      shader.vertexShader.replace('#include <uv_vertex>', '#include <uv_vertex>\ndetailUV=uv;')
    shader.fragmentShader =
      'varying vec2 detailUV; uniform sampler2D grain; uniform float tile, gain;\n' +
      shader.fragmentShader.replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        diffuseColor.rgb += vec3(texture2D(grain,detailUV*tile).r*gain);`,
      )
  }
  material.needsUpdate = true
}

export function resized(map, max) {
  const { width: w, height: h } = map.image
  if (!max || Math.max(w, h) <= max) return map
  const canvas = document.createElement('canvas'),
    scale = max / Math.max(w, h)
  canvas.width = Math.max(1, Math.round(w * scale))
  canvas.height = Math.max(1, Math.round(h * scale))
  const ctx = canvas.getContext('2d')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(map.image, 0, 0, canvas.width, canvas.height)
  const copy = map.clone()
  copy.source = new T.Source(canvas)
  copy.needsUpdate = true
  return copy
}
