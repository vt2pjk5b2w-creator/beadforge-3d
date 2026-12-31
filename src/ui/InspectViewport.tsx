import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import type { MeshModel } from '../mesh3d/types.ts'
import type { UnifiedVoxelModel } from '../mesh3d/unifiedVoxel.ts'

interface Props {
  mesh?: MeshModel | null
  voxels?: UnifiedVoxelModel | null
  testId?: string
}

export function InspectViewport({ mesh, voxels, testId = 'p0-viewport' }: Props) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const host = ref.current
    if (!host) return
    const scene = new THREE.Scene()
    scene.background = new THREE.Color('#161310')
    const camera = new THREE.PerspectiveCamera(42, 1, 0.01, 200)
    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    host.appendChild(renderer.domElement)
    scene.add(new THREE.AmbientLight(0xffffff, 0.85))
    const key = new THREE.DirectionalLight(0xffffff, 1.2)
    key.position.set(4, 8, 6)
    scene.add(key)
    const fill = new THREE.DirectionalLight(0xfff1dc, 0.45)
    fill.position.set(-5, 3, -4)
    scene.add(fill)

    const group = new THREE.Group()
    const bounds = new THREE.Box3()

    if (mesh?.triangles.length) {
      const positions: number[] = []
      const colors: number[] = []
      for (const triangle of mesh.triangles) {
        for (const p of [triangle.a, triangle.b, triangle.c]) {
          positions.push(p.x, p.y, p.z)
          const color = triangle.color ?? { r: 210, g: 196, b: 176 }
          colors.push(color.r / 255, color.g / 255, color.b / 255)
        }
      }
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
      geometry.computeVertexNormals()
      const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.48, metalness: 0.04, side: THREE.DoubleSide })
      const object = new THREE.Mesh(geometry, material)
      group.add(object)
      bounds.expandByObject(object)
    }

    if (voxels) {
      const occupied = voxels.voxels.filter((voxel) => voxel.occupied)
      const [w, , d] = voxels.metadata.dimensions
      const ox = (w - 1) / 2
      const oz = (d - 1) / 2
      const geo = new THREE.BoxGeometry(0.86, 0.86, 0.86)
      const mat = new THREE.MeshStandardMaterial({ roughness: 0.42 })
      const cubes = new THREE.InstancedMesh(geo, mat, Math.max(1, occupied.length))
      const dummy = new THREE.Object3D()
      const color = new THREE.Color()
      occupied.forEach((voxel, index) => {
        dummy.position.set(voxel.x - ox, voxel.y + 0.43, voxel.z - oz)
        dummy.updateMatrix()
        cubes.setMatrixAt(index, dummy.matrix)
        cubes.setColorAt(index, color.setRGB(voxel.rgb[0] / 255, voxel.rgb[1] / 255, voxel.rgb[2] / 255))
      })
      cubes.count = occupied.length
      cubes.instanceMatrix.needsUpdate = true
      if (cubes.instanceColor) cubes.instanceColor.needsUpdate = true
      cubes.computeBoundingBox()
      cubes.computeBoundingSphere()
      cubes.frustumCulled = false
      if (cubes.boundingBox) bounds.union(cubes.boundingBox)
      group.add(cubes)
    }

    if (!bounds.isEmpty()) {
      const size = new THREE.Vector3()
      const center = new THREE.Vector3()
      bounds.getSize(size)
      bounds.getCenter(center)
      const ground = new THREE.Mesh(
        new THREE.CircleGeometry(Math.max(size.x, size.z) * 0.85, 40),
        new THREE.MeshStandardMaterial({ color: '#2a241e', roughness: 0.95 }),
      )
      ground.rotation.x = -Math.PI / 2
      ground.position.set(center.x, bounds.min.y - 0.02, center.z)
      group.add(ground)
    }

    scene.add(group)
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.enablePan = true

    const fit = () => {
      const w = host.clientWidth || 480
      const h = host.clientHeight || 360
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      renderer.setSize(w, h, false)
      const size = new THREE.Vector3()
      const center = new THREE.Vector3()
      if (bounds.isEmpty()) {
        size.set(2, 2, 2)
        center.set(0, 1, 0)
      } else {
        bounds.getSize(size)
        bounds.getCenter(center)
      }
      const radius = Math.max(size.x, size.y, size.z, 0.5)
      camera.position.set(center.x + radius * 1.6, center.y + radius * 1.15, center.z + radius * 1.8)
      controls.target.copy(center)
      controls.update()
    }
    fit()

    const ro = new ResizeObserver(fit)
    ro.observe(host)
    let raf = 0
    const tick = () => {
      raf = requestAnimationFrame(tick)
      controls.update()
      renderer.render(scene, camera)
    }
    tick()

    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      controls.dispose()
      renderer.dispose()
      host.removeChild(renderer.domElement)
    }
  }, [mesh, voxels])

  return <div className="preview3d" data-testid={testId} ref={ref} />
}
