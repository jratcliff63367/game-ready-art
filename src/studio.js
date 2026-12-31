import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'

export function studio(stage) {
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true })
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.VSMShadowMap
  renderer.toneMapping = T.ACESFilmicToneMapping
  const canvas = renderer.domElement
  stage.append(canvas)
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(35, 1, 0.001, 100)
  const controls = new OrbitControls(camera, canvas)
  controls.mouseButtons = { LEFT: T.MOUSE.ROTATE, MIDDLE: T.MOUSE.PAN, RIGHT: null }
  const pmrem = new T.PMREMGenerator(renderer),
    room = new RoomEnvironment()
  scene.environment = pmrem.fromScene(room, 0.03).texture
  scene.environmentIntensity = 0.78
  pmrem.dispose()
  room.dispose()
  const key = new T.DirectionalLight(0xffebd8, 2.15)
  key.castShadow = true
  key.shadow.mapSize.set(1024, 1024)
  key.shadow.radius = 10
  key.shadow.blurSamples = 12
  const rim = new T.DirectionalLight(0xdbeaff, 1.85)
  rim.position.set(-2, 3, -3)
  scene.add(key, key.target, rim, new T.HemisphereLight(0xfff8ee, 0x968b85, 0.48))
  const floor = new T.Group(),
    body = new T.Group(),
    model = new T.Group()
  scene.add(floor, body)
  body.add(model)
  const shadow = new T.Mesh(new T.PlaneGeometry(100, 100), new T.ShadowMaterial({ opacity: 0.48 }))
  shadow.rotation.x = -Math.PI / 2
  shadow.receiveShadow = true
  const grid = new T.GridHelper(10, 100, 0xabb6bd, 0xabb6bd)
  grid.material.transparent = true
  grid.material.opacity = 0.115
  grid.material.depthWrite = false
  const base = new T.Mesh(
    new T.PlaneGeometry(10, 10),
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      vertexShader:
        'varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader:
        'varying vec2 v;void main(){gl_FragColor=vec4(.34,.35,.37,.55*(1.-smoothstep(.0,.44,length(v-.5))));}',
    }),
  )
  base.rotation.x = -Math.PI / 2
  base.renderOrder = -2
  grid.renderOrder = -1
  floor.add(base, grid, shadow)
  const axes = document.createElement('canvas')
  axes.width = axes.height = 152
  axes.style.width = '76px'
  document.querySelector('#axes').append(axes)
  function compass() {
    const ctx = axes.getContext('2d')
    ctx.clearRect(0, 0, 152, 152)
    ctx.font = 'bold 20px system-ui'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const inv = camera.quaternion.clone().invert()
    for (let i = 0; i < 3; i++) {
      const v = new T.Vector3().setComponent(i, 1).applyQuaternion(inv)
      const x = v.x * 54,
        y = -v.y * 54
      ctx.strokeStyle = ctx.fillStyle = ['#ff9687', '#c0ef81', '#83bbff'][i]
      ctx.lineWidth = 3
      ctx.beginPath()
      ctx.moveTo(76, 76)
      ctx.lineTo(76 + x * 0.72, 76 + y * 0.72)
      ctx.stroke()
      ctx.fillText('XYZ'[i], 76 + x, 76 + y)
    }
  }
  let bounds,
    span = 1,
    dirty = true
  function invalidate() {
    dirty = true
  }
  controls.addEventListener('change', invalidate)
  function frame() {
    if (!bounds) return
    const c = bounds.getCenter(new T.Vector3()),
      s = bounds.getSize(new T.Vector3())
    const dist = Math.max((s.x + s.z * 0.33) / camera.aspect, s.y + s.z * 0.38, span * 0.6) * 2.22
    camera.position.copy(c).addScaledVector(new T.Vector3(0.33, 0.24, 1).normalize(), dist)
    controls.target.copy(c)
    controls.minDistance = span * 0.035
    controls.maxDistance = span * 30
    camera.near = span * 0.001
    camera.far = span * 100
    camera.updateProjectionMatrix()
    controls.update()
    invalidate()
  }
  function resize() {
    const { clientWidth: w, clientHeight: h } = stage
    if (!w || !h) return
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    invalidate()
  }
  new ResizeObserver(resize).observe(stage)
  resize()
  function fit(box) {
    bounds = box
    const s = box.getSize(new T.Vector3())
    span = Math.max(s.x, s.y, s.z)
    floor.position.copy(box.getCenter(new T.Vector3()))
    floor.position.y = box.min.y
    floor.scale.setScalar(span)
    key.target.position.copy(floor.position)
    key.position.set(-2.8, 5, 2.2).multiplyScalar(span).add(floor.position)
    const sc = key.shadow.camera
    Object.assign(sc, {
      left: -1.6 * span,
      right: 1.6 * span,
      top: 1.6 * span,
      bottom: -1.6 * span,
      near: span * 0.01,
      far: span * 12,
    })
    sc.updateProjectionMatrix()
    key.shadow.normalBias = span * 0.001
    frame()
  }
  function draw() {
    if (!dirty) return
    dirty = false
    renderer.render(scene, camera)
    compass()
  }
  return {
    renderer,
    controls,
    canvas,
    camera,
    body,
    model,
    grid,
    shadow,
    floor,
    fit,
    frame,
    invalidate,
    draw,
  }
}
