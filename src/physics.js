// Keep the WebIDL module external to the bundler. Load only for cooking or simulation.
import glue from 'physx-js-webidl/physx-js-webidl.mjs?url'
import wasm from 'physx-js-webidl/physx-js-webidl.wasm?url'

let ready
export function physics() {
  return (ready ??= initialize().catch((e) => {
    ready = null
    throw e
  }))
}

async function initialize() {
  const init = (await import(/* @vite-ignore */ glue)).default
  const P = await init({ locateFile: () => wasm })
  const T = P.PxTopLevelFunctions.prototype,
    version = T.PHYSICS_VERSION
  const foundation = T.CreateFoundation(version, new P.PxDefaultAllocator(), new P.PxDefaultErrorCallback())
  const scale = new P.PxTolerancesScale(),
    sdk = T.CreatePhysics(version, foundation, scale)
  T.InitExtensions(sdk)
  const desc = new P.PxSceneDesc(scale)
  desc.gravity = new P.PxVec3(0, -9.81, 0)
  desc.cpuDispatcher = T.DefaultCpuDispatcherCreate(0)
  desc.filterShader = T.DefaultFilterShader()
  const scene = sdk.createScene(desc),
    mat = sdk.createMaterial(0.55, 0.45, 0.18)
  const cooking = new P.PxCookingParams(scale)
  const filter = new P.PxFilterData(1, 1, 0, 0)
  const pose = () => new P.PxTransform(P.PxIDENTITYEnum.PxIdentity)
  const world = pose(),
    local = pose()
  let mesh, body, floor, joint

  function release() {
    if (joint) {
      joint.release()
      joint = null
      body.wakeUp()
    }
  }
  function stop() {
    release()
    if (body) {
      body.release()
      body = null
    }
    if (floor) {
      floor.release()
      floor = null
    }
  }
  function clear() {
    stop()
    if (mesh) {
      mesh.release()
      mesh = null
    }
  }
  // Read the actual cooked polygons, including PhysX's vertex-limit approximation.
  function cook(points) {
    clear()
    const data = new P.PxArray_PxVec3(points.length / 3),
      d = new P.PxConvexMeshDesc()
    try {
      new Float32Array(P.HEAPU8.buffer, P.getPointer(data.begin()), points.length).set(points)
      d.points.count = data.size()
      d.points.stride = 12
      d.points.data = data.begin()
      d.flags.raise(P.PxConvexFlagEnum.eCOMPUTE_CONVEX)
      mesh = T.CreateConvexMesh(cooking, d)
      if (!mesh || !P.getPointer(mesh)) {
        mesh = null
        throw Error('Convex cooking failed. Check model volume and scale.')
      }
    } finally {
      P.destroy(d)
      P.destroy(data)
    }
    const vertices = Array.from(
      new Float32Array(P.HEAPU8.buffer, P.getPointer(mesh.getVertices()), mesh.getNbVertices() * 3),
    )
    const start = mesh.getIndexBuffer(),
      read = (i) => P.NativeArrayHelpers.prototype.getU8At(start, i),
      poly = new P.PxHullPolygon(),
      indices = []
    for (let i = 0; i < mesh.getNbPolygons(); i++) {
      mesh.getPolygonData(i, poly)
      const k = poly.mIndexBase
      for (let j = 2; j < poly.mNbVerts; j++) indices.push(read(k), read(k + j - 1), read(k + j))
    }
    P.destroy(poly)
    return { type: 'convex', vertices, indices }
  }

  function start(y, mass) {
    stop()
    const plane = new P.PxPlane(0, 1, 0, -y),
      shape = new P.PxConvexMeshGeometry(mesh),
      origin = pose()
    floor = P.PxExtensionTopLevelFunctions.prototype.CreatePlane(sdk, plane, mat, filter)
    const collider = sdk.createShape(shape, mat, true)
    collider.setSimulationFilterData(filter)
    body = sdk.createRigidDynamic(origin)
    body.attachShape(collider)
    collider.release()
    P.PxRigidBodyExt.prototype.setMassAndUpdateInertia(body, mass)
    body.setAngularDamping(0.4)
    scene.addActor(floor)
    scene.addActor(body)
    P.destroy(plane)
    P.destroy(shape)
    P.destroy(origin)
  }

  function setPoint(t, p) {
    const v = t.p
    v.x = p.x
    v.y = p.y
    v.z = p.z
    t.p = v
  }
  function grab(point, anchor) {
    release()
    setPoint(world, point)
    setPoint(local, anchor)
    joint = T.DistanceJointCreate(sdk, null, world, body, local)
    joint.setMaxDistance(0)
    joint.setTolerance(0.0001)
    joint.setStiffness(700 * body.getMass())
    joint.setDamping(45 * body.getMass())
    joint.setDistanceJointFlag(P.PxDistanceJointFlagEnum.eMAX_DISTANCE_ENABLED, true)
    joint.setDistanceJointFlag(P.PxDistanceJointFlagEnum.eSPRING_ENABLED, true)
    body.wakeUp()
  }
  function move(point) {
    if (!joint) return
    setPoint(world, point)
    joint.setLocalPose(P.PxJointActorIndexEnum.eACTOR0, world)
    body.wakeUp()
  }
  function step(dt, object) {
    scene.simulate(dt)
    scene.fetchResults(true)
    const t = body.getGlobalPose(),
      p = t.p,
      q = t.q
    object.position.set(p.x, p.y, p.z)
    object.quaternion.set(q.x, q.y, q.z, q.w)
  }
  return { cook, start, stop, clear, grab, move, release, step, sleeping: () => body.isSleeping() }
}
