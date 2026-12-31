import { MeshoptSimplifier as opt } from 'meshoptimizer'

self.onmessage = async ({ data: { meshes, targets } }) => {
  try {
    await opt.ready
    const result = targets.map((fraction) =>
      meshes.map(({ index, attributes }) => {
        const { position, normal, uv } = attributes
        const n = position.array.length / 3,
          target = Math.max(3, 3 * Math.round((index.length * fraction) / 3))
        if (target >= index.length) return { index, attributes }
        const stride = uv ? 5 : 3,
          a = new Float32Array(n * stride)
        for (let i = 0; i < n; i++) {
          a.set(normal.array.subarray(3 * i, 3 * i + 3), stride * i)
          if (uv) a.set(uv.array.subarray(i * 2, i * 2 + 2), stride * i + 3)
        }
        const weights = [0.25, 0.25, 0.25, 1, 1].slice(0, stride)
        const [out] = opt.simplifyWithAttributes(
          index,
          position.array,
          3,
          a,
          stride,
          weights,
          null,
          target,
          1,
        )
        if (!out.length) throw Error('Reduction removed a primitive. Use a higher target.')
        const [remap, count] = opt.compactMesh(out)
        const compact = {}
        for (const [name, { array, itemSize: s, normalized }] of Object.entries(attributes)) {
          const dst = new array.constructor(count * s)
          for (let i = 0; i < remap.length; i++) {
            if (remap[i] === 0xffffffff) continue
            for (let j = 0; j < s; j++) dst[remap[i] * s + j] = array[i * s + j]
          }
          compact[name] = { array: dst, itemSize: s, normalized }
        }
        return { index: out, attributes: compact }
      }),
    )
    self.postMessage({ result })
  } catch (e) {
    self.postMessage({ error: e.message })
  }
}
