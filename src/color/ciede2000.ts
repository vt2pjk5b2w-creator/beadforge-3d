import type { Lab } from '../types/project.ts'

const deg2rad = (d: number) => (d * Math.PI) / 180
const rad2deg = (r: number) => (r * 180) / Math.PI

function hp(b: number, ap: number): number {
  if (ap === 0 && b === 0) return 0
  const h = rad2deg(Math.atan2(b, ap))
  return h >= 0 ? h : h + 360
}

export function ciede2000(lab1: Lab, lab2: Lab): number {
  const kL = 1
  const kC = 1
  const kH = 1
  const C1 = Math.hypot(lab1.a, lab1.b)
  const C2 = Math.hypot(lab2.a, lab2.b)
  const Cab = (C1 + C2) / 2
  const G = 0.5 * (1 - Math.sqrt(Cab ** 7 / (Cab ** 7 + 25 ** 7)))
  const a1p = (1 + G) * lab1.a
  const a2p = (1 + G) * lab2.a
  const C1p = Math.hypot(a1p, lab1.b)
  const C2p = Math.hypot(a2p, lab2.b)
  const h1p = hp(lab1.b, a1p)
  const h2p = hp(lab2.b, a2p)

  const dLp = lab2.L - lab1.L
  const dCp = C2p - C1p
  let dhp = 0
  if (C1p * C2p !== 0) {
    const diff = h2p - h1p
    if (Math.abs(diff) <= 180) dhp = diff
    else if (diff > 180) dhp = diff - 360
    else dhp = diff + 360
  }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin(deg2rad(dhp) / 2)

  const Lp = (lab1.L + lab2.L) / 2
  const Cp = (C1p + C2p) / 2
  let hpBar = h1p + h2p
  if (C1p * C2p !== 0) {
    if (Math.abs(h1p - h2p) <= 180) hpBar = (h1p + h2p) / 2
    else if (h1p + h2p < 360) hpBar = (h1p + h2p + 360) / 2
    else hpBar = (h1p + h2p - 360) / 2
  }

  const T =
    1 -
    0.17 * Math.cos(deg2rad(hpBar - 30)) +
    0.24 * Math.cos(deg2rad(2 * hpBar)) +
    0.32 * Math.cos(deg2rad(3 * hpBar + 6)) -
    0.2 * Math.cos(deg2rad(4 * hpBar - 63))
  const dTheta = 30 * Math.exp(-(((hpBar - 275) / 25) ** 2))
  const Rc = 2 * Math.sqrt(Cp ** 7 / (Cp ** 7 + 25 ** 7))
  const Sl = 1 + (0.015 * (Lp - 50) ** 2) / Math.sqrt(20 + (Lp - 50) ** 2)
  const Sc = 1 + 0.045 * Cp
  const Sh = 1 + 0.015 * Cp * T
  const Rt = -Math.sin(deg2rad(2 * dTheta)) * Rc

  return Math.sqrt(
    (dLp / (kL * Sl)) ** 2 +
      (dCp / (kC * Sc)) ** 2 +
      (dHp / (kH * Sh)) ** 2 +
      Rt * (dCp / (kC * Sc)) * (dHp / (kH * Sh)),
  )
}
