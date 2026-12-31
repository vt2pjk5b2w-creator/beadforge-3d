import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { hexToRgb } from '../color/lab.ts'
import { placePart } from '../manufacturing/assembly3d.ts'
import type { Palette, Part } from '../types/project.ts'

interface Props {
  parts: Part[]
  palette: Palette
  explode: number
  hidden: Record<string, boolean>
}

function explodeOffset(part: Part, explode: number, layerCount: number): { x: number; y: number; z: number } {
  if (explode <= 0) return { x: 0, y: 0, z: 0 }
  if (part.type === 'layer-plate') {
    const layerIndex = part.layerIndex ?? 0
    const mid = (layerCount - 1) / 2
    if (part.orientation === 'top' || part.orientation === 'bottom') return { x: 0, y: (layerIndex - mid) * explode * 3.2, z: 0 }
    if (part.orientation === 'side') return { x: (layerIndex - mid) * explode * 16, y: 0, z: 0 }
    return { x: (layerIndex - mid) * explode * 16, y: 0, z: layerIndex * explode * 0.4 }
  }
  if (part.overlay || part.type === 'accessory') return { x: 0, y: 0, z: explode * 8 }
  if (part.type === 'positioning-peg') return { x: 0, y: -explode * 2, z: -explode * 6 }
  if (part.type === 'side-stop') {
    const side = part.name.includes('左') || part.nameEn.toLowerCase().includes('left') ? -1 : 1
    return { x: side * explode * 10, y: 0, z: -explode * 3 }
  }
  if (part.type === 'internal-brace') return { x: 0, y: explode * 4, z: -explode * 5 }
  if (part.type === 'bottom-support' || part.type === 'base-plate') return { x: 0, y: explode * 6, z: 0 }
  if (part.type === 'front-plate') return { x: 0, y: 0, z: -explode * 4 }
  if (part.type === 'back-plate') return { x: 0, y: 0, z: explode * 4 }
  return { x: explode * 6, y: explode * 2, z: 0 }
}

export function Preview3D({ parts, palette, explode, hidden }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const rot = useRef({ x: 0.04, y: -0.12 })
  const dist = useRef(1)

  useEffect(() => {
    const host = ref.current
    if (!host) return
    const scene = new THREE.Scene()
    scene.background = new THREE.Color('#161310')
    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 800)
    const renderer = new THREE.WebGLRenderer({ antialias: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    host.appendChild(renderer.domElement)
    const light = new THREE.DirectionalLight(0xffffff, 1.35)
    light.position.set(10, 18, 22)
    scene.add(light)
    const fill = new THREE.DirectionalLight(0xffffff, 0.7)
    fill.position.set(-12, 8, 16)
    scene.add(fill)
    const rim = new THREE.DirectionalLight(0xfff1dc, 0.45)
    rim.position.set(0, 6, -14)
    scene.add(rim)
    scene.add(new THREE.AmbientLight(0xffffff, 0.9))

    const hexOf = new Map(palette.colors.map((c) => [c.code, c.hex]))
    const group = new THREE.Group()
    const visible = parts.filter((p) => !hidden[p.id] && !p.calibration)
    const layers = visible.filter((p) => p.type === 'layer-plate')
    const layerCount = Math.max(1, layers.length)
    const placed = visible.flatMap((part) => {
      const shift = explodeOffset(part, explode, layerCount)
      return placePart(part).map((bead) => ({ part, bead, shift }))
    })

    let cx = 0
    let cy = 0
    let cz = 0
    if (placed.length) {
      for (const item of placed) {
        cx += item.bead.x
        cy += item.bead.y
        cz += item.bead.z
      }
      cx /= placed.length
      cy /= placed.length
      cz /= placed.length
    }

    const bounds = new THREE.Box3()
    for (const item of placed) {
      const hex = hexOf.get(item.bead.code) ?? '#cccccc'
      const { r, g, b } = hexToRgb(hex)
      const geo = new THREE.CylinderGeometry(0.42, 0.42, 0.38, 10)
      const mat = new THREE.MeshStandardMaterial({ color: new THREE.Color(r / 255, g / 255, b / 255), roughness: 0.42 })
      const mesh = new THREE.Mesh(geo, mat)
      const horizontal = item.part.orientation === 'top' || item.part.orientation === 'bottom'
      if (!horizontal) mesh.rotation.x = Math.PI / 2
      const x = item.bead.x + item.shift.x - cx
      const y = -(item.bead.y + item.shift.y - cy)
      const z = item.bead.z + item.shift.z - cz
      mesh.position.set(x, y, z)
      group.add(mesh)
      bounds.expandByPoint(mesh.position)
    }

    if (!bounds.isEmpty()) {
      const size = new THREE.Vector3()
      const center = new THREE.Vector3()
      bounds.getSize(size)
      bounds.getCenter(center)
      const ground = new THREE.Mesh(
        new THREE.CircleGeometry(Math.max(size.x, size.z) * 0.72, 32),
        new THREE.MeshStandardMaterial({ color: '#2a241e', roughness: 0.95 }),
      )
      ground.rotation.x = -Math.PI / 2
      ground.position.set(center.x, bounds.min.y - 0.28, center.z)
      group.add(ground)
    }

    group.rotation.x = rot.current.x
    group.rotation.y = rot.current.y
    scene.add(group)

    const fit = () => {
      const stackedUp = visible.some((part) => part.type === 'layer-plate' && (part.orientation === 'top' || part.orientation === 'bottom'))
      host.style.height = stackedUp && explode > 0.05 ? '860px' : ''
      const w = host.clientWidth || 480
      const h = host.clientHeight || 360
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      renderer.setSize(w, h, false)
      const size = new THREE.Vector3()
      const center = new THREE.Vector3()
      if (bounds.isEmpty()) {
        size.set(8, 8, 8)
        center.set(0, 0, 0)
      } else {
        bounds.getSize(size)
        bounds.getCenter(center)
      }
      const pad = 2.8
      const fov = (camera.fov * Math.PI) / 180
      const fitH = (size.y + pad) / (2 * Math.tan(fov / 2))
      const fitW = (size.x + pad) / (2 * Math.tan(fov / 2) * Math.max(camera.aspect, 0.2))
      const distance = Math.max(fitH, fitW, size.z + pad) * 1.35 * dist.current
      if (stackedUp && explode > 0.05) {
        // Frame the exploded stack so each plate stays wide enough to read.
        const tight = Math.max(fitH, fitW, size.z + pad) * 1.05 * dist.current
        camera.position.set(center.x + tight * 0.42, center.y + tight * 0.55, center.z + tight * 0.95)
      } else if (stackedUp) {
        camera.position.set(center.x + distance * 0.62, center.y + distance * 0.78, center.z + distance * 0.72)
      } else if (explode >= 0.55) {
        camera.position.set(center.x + distance * 0.28, center.y + distance * 0.22, center.z + distance * 1.08)
      } else {
        camera.position.set(center.x + distance * 0.36, center.y + distance * 0.16, center.z + distance * 1.04)
      }
      camera.lookAt(center)
    }
    fit()

    let dragging = false
    let lastX = 0
    let lastY = 0
    const onDown = (e: PointerEvent) => {
      dragging = true
      lastX = e.clientX
      lastY = e.clientY
    }
    const onUp = () => {
      dragging = false
    }
    const onMove = (e: PointerEvent) => {
      if (!dragging) return
      rot.current.y += (e.clientX - lastX) * 0.01
      rot.current.x += (e.clientY - lastY) * 0.01
      group.rotation.y = rot.current.y
      group.rotation.x = rot.current.x
      lastX = e.clientX
      lastY = e.clientY
    }
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      dist.current = Math.min(2.4, Math.max(0.45, dist.current * (e.deltaY > 0 ? 1.08 : 0.92)))
      fit()
    }
    renderer.domElement.addEventListener('pointerdown', onDown)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointermove', onMove)
    renderer.domElement.addEventListener('wheel', onWheel, { passive: false })

    const ro = new ResizeObserver(fit)
    ro.observe(host)

    let raf = 0
    const tick = () => {
      raf = requestAnimationFrame(tick)
      renderer.render(scene, camera)
    }
    tick()

    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      renderer.domElement.removeEventListener('pointerdown', onDown)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointermove', onMove)
      renderer.domElement.removeEventListener('wheel', onWheel)
      renderer.dispose()
      host.removeChild(renderer.domElement)
    }
  }, [parts, palette, explode, hidden])

  return <div className="preview3d" ref={ref} />
}
