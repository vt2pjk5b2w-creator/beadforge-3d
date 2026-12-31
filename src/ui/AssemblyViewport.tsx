import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { hexToRgb } from '../color/lab.ts'
import { explodedPartOffset, planeAxes, type AssemblyPlan, type SplitAxis } from '../mesh3d/panelSplit.ts'
import { explodedSolidOffset } from '../mesh3d/solidPartSplitter.ts'
import type { UnifiedVoxelModel } from '../mesh3d/unifiedVoxel.ts'
import type { Palette } from '../types/project.ts'

interface Props {
  model: UnifiedVoxelModel
  plan: AssemblyPlan
  palette: Palette
  explode: number
  selectedPartId?: string | null
  onSelectPart?: (partId: string) => void
  testId?: string
}

function axisIndex(axis: SplitAxis): 0 | 1 | 2 {
  return axis === 'x' ? 0 : axis === 'y' ? 1 : 2
}

export function AssemblyViewport({
  model,
  plan,
  palette,
  explode,
  selectedPartId,
  onSelectPart,
  testId = 'p7-assembly-viewport',
}: Props) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const host = ref.current
    if (!host) return
    const scene = new THREE.Scene()
    scene.background = new THREE.Color('#161310')
    const camera = new THREE.PerspectiveCamera(42, 1, 0.01, 400)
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
    const [w, , d] = model.metadata.dimensions
    const ox = (w - 1) / 2
    const oz = (d - 1) / 2
    const hexOf = new Map(palette.colors.map((color) => [color.code, color.hex]))
    const layerCount = model.metadata.dimensions[axisIndex(plan.axis)]
    const occupied = model.voxels.filter((voxel) => voxel.occupied)
    const voxelByKey = new Map(occupied.map((voxel) => [`${voxel.x},${voxel.y},${voxel.z}`, voxel]))
    const modelCenter = occupied.length
      ? {
          x: occupied.reduce((sum, voxel) => sum + voxel.x, 0) / occupied.length,
          y: occupied.reduce((sum, voxel) => sum + voxel.y, 0) / occupied.length,
          z: occupied.reduce((sum, voxel) => sum + voxel.z, 0) / occupied.length,
        }
      : { x: 0, y: 0, z: 0 }
    const axes = planeAxes(plan.axis)
    const pickables: THREE.Object3D[] = []

    const geo = new THREE.BoxGeometry(0.86, 0.86, 0.86)
    for (const part of plan.parts) {
      const cells: Array<{ x: number; y: number; z: number; color: THREE.Color }> = []
      const owned = part.cells?.length
        ? part.cells
        : (() => {
            const fallback: Array<{ x: number; y: number; z: number; code: string }> = []
            for (let y = 0; y < part.height; y++) {
              for (let x = 0; x < part.width; x++) {
                const code = part.grid[y][x]
                if (!code) continue
                const coord = { x: 0, y: 0, z: 0, code }
                coord[plan.axis] = part.layerIndex
                coord[axes.u] = part.originU + x
                coord[axes.v] = part.originV + y
                fallback.push(coord)
              }
            }
            return fallback
          })()
      for (const cell of owned) {
        const voxel = voxelByKey.get(`${cell.x},${cell.y},${cell.z}`)
        const hex = hexOf.get(cell.code)
        const rgb = hex ? hexToRgb(hex) : voxel ? { r: voxel.rgb[0], g: voxel.rgb[1], b: voxel.rgb[2] } : { r: 196, g: 188, b: 176 }
        cells.push({ x: cell.x, y: cell.y, z: cell.z, color: new THREE.Color(rgb.r / 255, rgb.g / 255, rgb.b / 255) })
      }
      if (!cells.length) continue
      const selected = selectedPartId === part.id
      const mat = new THREE.MeshStandardMaterial({
        roughness: 0.42,
        emissive: selected ? new THREE.Color('#c4492c') : new THREE.Color('#000000'),
        emissiveIntensity: selected ? 0.28 : 0,
      })
      const cubes = new THREE.InstancedMesh(geo, mat, cells.length)
      const dummy = new THREE.Object3D()
      const shift =
        plan.mode === 'solid'
          ? explodedSolidOffset(part, plan, explode, modelCenter)
          : explodedPartOffset(part.layerIndex, layerCount, explode, plan.axis)
      cells.forEach((cell, index) => {
        dummy.position.set(cell.x - ox + shift.x, cell.y + 0.43 + shift.y, cell.z - oz + shift.z)
        dummy.updateMatrix()
        cubes.setMatrixAt(index, dummy.matrix)
        cubes.setColorAt(index, cell.color)
        bounds.expandByPoint(dummy.position)
      })
      cubes.instanceMatrix.needsUpdate = true
      if (cubes.instanceColor) cubes.instanceColor.needsUpdate = true
      cubes.computeBoundingBox()
      cubes.computeBoundingSphere()
      cubes.frustumCulled = false
      cubes.userData.partId = part.id
      group.add(cubes)
      pickables.push(cubes)
    }

    for (const rod of plan.rods) {
      const startShift = explodedPartOffset(rod.layerStart, layerCount, explode, plan.axis)
      const endShift = explodedPartOffset(rod.layerEnd, layerCount, explode, plan.axis)
      const start = { x: 0, y: 0, z: 0 }
      const end = { x: 0, y: 0, z: 0 }
      start[plan.axis] = rod.layerStart
      end[plan.axis] = rod.layerEnd
      start[axes.u] = rod.u
      end[axes.u] = rod.u
      start[axes.v] = rod.v
      end[axes.v] = rod.v
      const a = new THREE.Vector3(start.x - ox + startShift.x, start.y + 0.43 + startShift.y, start.z - oz + startShift.z)
      const b = new THREE.Vector3(end.x - ox + endShift.x, end.y + 0.43 + endShift.y, end.z - oz + endShift.z)
      const dir = new THREE.Vector3().subVectors(b, a)
      const length = Math.max(1.2, dir.length() + 1.4)
      const rodGeo = new THREE.CylinderGeometry(0.2, 0.2, length, 12)
      const rodMat = new THREE.MeshStandardMaterial({ color: '#e8eef6', metalness: 0.62, roughness: 0.22 })
      const mesh = new THREE.Mesh(rodGeo, rodMat)
      const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5)
      mesh.position.copy(mid)
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.lengthSq() > 1e-8 ? dir.clone().normalize() : new THREE.Vector3(0, 1, 0))
      group.add(mesh)
      bounds.expandByPoint(a)
      bounds.expandByPoint(b)
    }

    if (!bounds.isEmpty()) {
      const size = new THREE.Vector3()
      const center = new THREE.Vector3()
      bounds.getSize(size)
      bounds.getCenter(center)
      const ground = new THREE.Mesh(
        new THREE.CircleGeometry(Math.max(size.x, size.z, 1) * 0.9, 40),
        new THREE.MeshStandardMaterial({ color: '#2a241e', roughness: 0.95 }),
      )
      ground.rotation.x = -Math.PI / 2
      ground.position.set(center.x, bounds.min.y - 0.08, center.z)
      group.add(ground)
    }

    scene.add(group)
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.enablePan = true

    const fit = () => {
      const widthPx = host.clientWidth || 480
      const heightPx = host.clientHeight || 360
      camera.aspect = widthPx / heightPx
      camera.updateProjectionMatrix()
      renderer.setSize(widthPx, heightPx, false)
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
      camera.position.set(center.x + radius * 1.55, center.y + radius * 1.2, center.z + radius * 1.75)
      controls.target.copy(center)
      controls.update()
    }
    fit()

    const raycaster = new THREE.Raycaster()
    const pointer = new THREE.Vector2()
    let downX = 0
    let downY = 0
    const onDown = (event: PointerEvent) => {
      downX = event.clientX
      downY = event.clientY
    }
    const onUp = (event: PointerEvent) => {
      if (Math.hypot(event.clientX - downX, event.clientY - downY) > 4) return
      const rect = renderer.domElement.getBoundingClientRect()
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1
      raycaster.setFromCamera(pointer, camera)
      const hits = raycaster.intersectObjects(pickables, false)
      const partId = hits[0]?.object.userData.partId as string | undefined
      if (partId) onSelectPart?.(partId)
    }
    renderer.domElement.addEventListener('pointerdown', onDown)
    renderer.domElement.addEventListener('pointerup', onUp)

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
      renderer.domElement.removeEventListener('pointerdown', onDown)
      renderer.domElement.removeEventListener('pointerup', onUp)
      renderer.dispose()
      host.removeChild(renderer.domElement)
    }
  }, [model, plan, palette, explode, selectedPartId, onSelectPart])

  return <div className="preview3d" data-testid={testId} ref={ref} />
}
