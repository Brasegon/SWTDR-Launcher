import { useEffect, useRef } from 'react'

/**
 * Vue depuis le cockpit : champ d'étoiles et limbe d'une planète-cité plongée dans la nuit.
 * `jumping` déclenche le saut en hyperespace (les étoiles s'étirent, la planète s'efface).
 */

/** Générateur pseudo-aléatoire à graine : le même ciel à chaque lancement. */
function seeded(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

export function fitCanvas(canvas: HTMLCanvasElement, width: number, height: number): CanvasRenderingContext2D | null {
  const ratio = Math.min(window.devicePixelRatio || 1, 2)
  canvas.width = Math.round(width * ratio)
  canvas.height = Math.round(height * ratio)
  const ctx = canvas.getContext('2d')
  ctx?.setTransform(ratio, 0, 0, ratio, 0, 0)
  return ctx
}

/* ---------- Étoiles ---------- */

interface Star {
  /** Position à la profondeur 1, relative au point de fuite, en unités d'écran. */
  x: number
  y: number
  /** Profondeur : 1 = lointaine, proche de 0 = sur le point de sortir du champ. */
  z: number
  size: number
  alpha: number
  color: string
  /** Fondu d'apparition après un retour au lointain, de 0 à 1. */
  fade: number
}

const STAR_COLORS = ['255, 255, 255', '255, 255, 255', '255, 255, 255', '196, 220, 255', '255, 236, 200']
/** Vitesse de croisière en hyperespace, en profondeurs par seconde. */
const CRUISE = 0.5
/** Point de fuite, en fraction de la fenêtre : derrière le titre. */
const VANISH = { x: 0.5, y: 0.37 }

function createStars(count: number, width: number, height: number): Star[] {
  const random = seeded(1977)
  const unit = Math.max(width, height)
  const stars: Star[] = []
  for (let i = 0; i < count; i++) {
    const z = 0.22 + random() * 0.78
    const magnitude = random() ** 3
    stars.push({
      x: ((random() - VANISH.x) * width * z) / unit,
      y: ((random() - VANISH.y) * height * z) / unit,
      z,
      size: 0.5 + magnitude * 1.1,
      alpha: 0.28 + magnitude * 0.72,
      color: STAR_COLORS[Math.floor(random() * STAR_COLORS.length)],
      fade: 1
    })
  }
  return stars
}

/* ---------- Planète ---------- */

function drawPlanet(canvas: HTMLCanvasElement, width: number, height: number): void {
  const ctx = fitCanvas(canvas, width, height)
  if (!ctx) return
  ctx.clearRect(0, 0, width, height)

  // Un disque immense dont seul le sommet dépasse du bas de la fenêtre.
  const rise = clamp(height * 0.14, 60, 110)
  const radius = Math.max(width * 1.5, 1300)
  const cx = width * 0.4
  const cy = height - rise + radius
  const angleAt = (x: number) => Math.asin(clamp((x - cx) / radius, -1, 1))
  const onLimb = (angle: number) => ({ x: cx + radius * Math.sin(angle), y: cy - radius * Math.cos(angle) })
  // Le soleil se lève derrière le limbe, à droite.
  const sun = onLimb(angleAt(width * 0.74))

  ctx.beginPath()
  ctx.arc(cx, cy, radius, 0, Math.PI * 2)
  ctx.fillStyle = '#010204'
  ctx.fill()

  // Atmosphère : dessinée à pleine intensité, puis atténuée en s'éloignant du soleil.
  const glow = document.createElement('canvas')
  const g = fitCanvas(glow, width, height)
  if (g) {
    const halo = 38
    const outer = g.createRadialGradient(cx, cy, radius - 1, cx, cy, radius + halo)
    outer.addColorStop(0, 'rgba(150, 232, 250, 0.9)')
    outer.addColorStop(0.12, 'rgba(75, 213, 238, 0.42)')
    outer.addColorStop(0.45, 'rgba(60, 170, 235, 0.12)')
    outer.addColorStop(1, 'rgba(60, 170, 235, 0)')
    g.fillStyle = outer
    g.beginPath()
    g.arc(cx, cy, radius + halo, 0, Math.PI * 2)
    g.arc(cx, cy, radius - 1, 0, Math.PI * 2, true)
    g.fill()

    const depth = 80
    const inner = g.createRadialGradient(cx, cy, radius - depth, cx, cy, radius)
    inner.addColorStop(0, 'rgba(75, 213, 238, 0)')
    inner.addColorStop(0.7, 'rgba(75, 213, 238, 0.09)')
    inner.addColorStop(1, 'rgba(150, 232, 250, 0.55)')
    g.fillStyle = inner
    g.beginPath()
    g.arc(cx, cy, radius, 0, Math.PI * 2)
    g.arc(cx, cy, radius - depth, 0, Math.PI * 2, true)
    g.fill()

    g.strokeStyle = 'rgba(232, 251, 255, 1)'
    g.lineWidth = 1.3
    g.beginPath()
    g.arc(cx, cy, radius, 0, Math.PI * 2)
    g.stroke()

    g.globalCompositeOperation = 'destination-in'
    const falloff = g.createRadialGradient(sun.x, sun.y, 0, sun.x, sun.y, width * 0.8)
    falloff.addColorStop(0, 'rgba(0, 0, 0, 1)')
    falloff.addColorStop(0.3, 'rgba(0, 0, 0, 0.6)')
    falloff.addColorStop(0.65, 'rgba(0, 0, 0, 0.28)')
    falloff.addColorStop(1, 'rgba(0, 0, 0, 0.12)')
    g.fillStyle = falloff
    g.fillRect(0, 0, width, height)
    ctx.drawImage(glow, 0, 0, width, height)
  }

  // Lumières de la ville, sur la face nocturne. Coordonnées de surface : `theta` le long du
  // limbe, `psi` la distance angulaire au limbe — la perspective les écrase près de l'horizon.
  const random = seeded(66)
  const thetaMin = angleAt(0) - 0.03
  const thetaMax = angleAt(width) + 0.03
  const psiMax = Math.acos(clamp(1 - (rise + 70) / radius, 0, 1))
  ctx.globalCompositeOperation = 'lighter'

  const light = (theta: number, psi: number, alpha: number, size: number, color: string) => {
    if (psi < 0.02 || psi > psiMax + 0.05 || theta < thetaMin || theta > thetaMax) return
    const r = radius * Math.cos(psi)
    const x = cx + r * Math.sin(theta)
    const y = cy - r * Math.cos(theta)
    // Estompées par l'atmosphère à l'horizon, et par le jour près du soleil.
    const haze = clamp((psi - 0.02) / 0.07, 0, 1)
    const night = clamp(Math.hypot(x - sun.x, y - sun.y) / (width * 0.3), 0.12, 1)
    ctx.globalAlpha = alpha * haze * night
    ctx.fillStyle = color
    ctx.fillRect(x - size / 2, y - size / 2, size, size)
  }
  const tone = () => {
    const pick = random()
    return pick < 0.72 ? '#ffcf70' : pick < 0.93 ? '#fff0c4' : '#9fe4f5'
  }

  interface Hub {
    theta: number
    psi: number
    reach: number
  }
  const hubs: Hub[] = []
  for (let i = 0; i < 22; i++) {
    hubs.push({
      theta: thetaMin + random() * (thetaMax - thetaMin),
      psi: 0.07 + random() ** 0.8 * (psiMax - 0.05),
      reach: 0.016 + random() * 0.045
    })
  }

  for (const hub of hubs) {
    const stretch = 1 / Math.cos(hub.psi)
    const at = (distance: number, bearing: number) =>
      [hub.theta + distance * Math.cos(bearing) * stretch, hub.psi + distance * Math.sin(bearing)] as const
    // Cœur dense.
    for (let i = 0; i < 70; i++) {
      const [theta, psi] = at(hub.reach * 0.16 * Math.sqrt(random()), random() * Math.PI * 2)
      light(theta, psi, 0.5 + random() * 0.5, 1 + random() * 0.6, tone())
    }
    // Boulevards concentriques.
    const rings = 2 + Math.floor(random() * 4)
    for (let ring = 1; ring <= rings; ring++) {
      const distance = (hub.reach * ring) / rings
      const count = Math.floor((distance * Math.PI * 2) / 0.0017)
      for (let i = 0; i < count; i++) {
        if (random() < 0.3) continue
        const [theta, psi] = at(distance, (i / count) * Math.PI * 2)
        light(theta, psi, 0.22 + random() * 0.5, 0.8 + random() * 0.5, tone())
      }
    }
    // Avenues rayonnantes.
    const spokes = 5 + Math.floor(random() * 6)
    for (let spoke = 0; spoke < spokes; spoke++) {
      const bearing = random() * Math.PI * 2
      const length = hub.reach * (0.7 + random() * 0.9)
      for (let distance = hub.reach * 0.15; distance < length; distance += 0.0019) {
        if (random() < 0.25) continue
        const [theta, psi] = at(distance, bearing)
        light(theta, psi, 0.2 + random() * 0.45, 0.8 + random() * 0.4, tone())
      }
    }
  }

  // Artères entre villes voisines.
  for (const hub of hubs) {
    const nearest = hubs
      .filter((other) => other !== hub)
      .sort(
        (a, b) =>
          Math.hypot(a.theta - hub.theta, a.psi - hub.psi) - Math.hypot(b.theta - hub.theta, b.psi - hub.psi)
      )
      .slice(0, 2)
    for (const other of nearest) {
      const span = Math.hypot(other.theta - hub.theta, other.psi - hub.psi)
      const steps = Math.floor(span / 0.0021)
      for (let i = 0; i < steps; i++) {
        if (random() < 0.35) continue
        const t = i / steps
        light(
          hub.theta + (other.theta - hub.theta) * t + (random() - 0.5) * 0.0015,
          hub.psi + (other.psi - hub.psi) * t + (random() - 0.5) * 0.0015,
          0.16 + random() * 0.36,
          0.8 + random() * 0.4,
          tone()
        )
      }
    }
  }

  // Tissu urbain diffus.
  for (let i = 0; i < 9000; i++) {
    light(
      thetaMin + random() * (thetaMax - thetaMin),
      0.02 + random() * psiMax,
      0.05 + random() ** 2 * 0.3,
      0.8,
      tone()
    )
  }

  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'source-over'
}

/* ---------- Composant ---------- */

export function Space({ jumping }: { jumping: boolean }) {
  const rootRef = useRef<HTMLDivElement>(null)
  const starsRef = useRef<HTMLCanvasElement>(null)
  const planetRef = useRef<HTMLCanvasElement>(null)
  const jumpingRef = useRef(jumping)
  const wakeRef = useRef<() => void>(() => undefined)

  useEffect(() => {
    const root = rootRef.current
    const starsCanvas = starsRef.current
    const planetCanvas = planetRef.current
    if (!root || !starsCanvas || !planetCanvas) return

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const random = seeded(4)
    let width = 0
    let height = 0
    let ctx: CanvasRenderingContext2D | null = null
    let stars: Star[] = []
    let speed = 0
    let frame = 0
    let last = 0

    const draw = () => {
      if (!ctx) return
      const unit = Math.max(width, height)
      const vx = width * VANISH.x
      const vy = height * VANISH.y
      const warp = speed / CRUISE
      ctx.clearRect(0, 0, width, height)

      if (warp > 0.01) {
        const tunnel = ctx.createRadialGradient(vx, vy, 0, vx, vy, unit * 0.42)
        tunnel.addColorStop(0, `rgba(75, 213, 238, ${0.16 * warp})`)
        tunnel.addColorStop(1, 'rgba(75, 213, 238, 0)')
        ctx.fillStyle = tunnel
        ctx.fillRect(0, 0, width, height)
      }

      ctx.lineCap = 'round'
      // La traînée s'allonge avec la vitesse.
      const trail = speed * (0.05 + 0.2 * warp)
      for (const star of stars) {
        const x = vx + (star.x / star.z) * unit
        const y = vy + (star.y / star.z) * unit
        const alpha = star.alpha * star.fade
        if (trail < 0.0004) {
          ctx.fillStyle = `rgba(${star.color}, ${alpha})`
          ctx.beginPath()
          ctx.arc(x, y, star.size, 0, Math.PI * 2)
          ctx.fill()
          continue
        }
        // Deux tronçons : une queue estompée, puis une tête franche.
        const color = warp > 0.5 ? '214, 236, 255' : star.color
        const tail = star.z + trail
        const middle = star.z + trail * 0.4
        const mx = vx + (star.x / middle) * unit
        const my = vy + (star.y / middle) * unit
        ctx.lineWidth = star.size * (1.1 + (1 - star.z) * 0.9)
        ctx.strokeStyle = `rgba(${color}, ${alpha * 0.35})`
        ctx.beginPath()
        ctx.moveTo(vx + (star.x / tail) * unit, vy + (star.y / tail) * unit)
        ctx.lineTo(mx, my)
        ctx.stroke()
        ctx.strokeStyle = `rgba(${color}, ${alpha})`
        ctx.beginPath()
        ctx.moveTo(mx, my)
        ctx.lineTo(x, y)
        ctx.stroke()
      }
    }

    const step = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      const target = jumpingRef.current ? CRUISE : 0
      // Accélération progressive, freinage plus sec.
      speed += (target - speed) * (1 - Math.exp(-dt / (target > speed ? 1.1 : 0.45)))
      if (!jumpingRef.current && speed < 0.002) speed = 0

      const unit = Math.max(width, height)
      const edgeX = (width * Math.max(VANISH.x, 1 - VANISH.x) + 40) / unit
      const edgeY = (height * Math.max(VANISH.y, 1 - VANISH.y) + 40) / unit
      for (const star of stars) {
        star.z -= speed * dt
        star.fade = Math.min(1, star.fade + dt * 2.5)
        if (star.z < 0.03 || Math.abs(star.x / star.z) > edgeX || Math.abs(star.y / star.z) > edgeY) {
          // Sortie du champ : elle repart du lointain.
          star.z = 0.75 + random() * 0.25
          star.x = ((random() - VANISH.x) * width * star.z) / unit
          star.y = ((random() - VANISH.y) * height * star.z) / unit
          star.fade = 0
        }
      }
      draw()
      frame = speed > 0 || jumpingRef.current ? requestAnimationFrame(step) : 0
    }

    const wake = () => {
      if (frame || reducedMotion.matches) return
      last = performance.now()
      frame = requestAnimationFrame(step)
    }
    wakeRef.current = wake

    const resize = () => {
      width = root.clientWidth
      height = root.clientHeight
      if (!width || !height) return
      ctx = fitCanvas(starsCanvas, width, height)
      if (stars.length === 0) stars = createStars(Math.round(clamp((width * height) / 1100, 400, 1600)), width, height)
      draw()
      drawPlanet(planetCanvas, width, height)
    }
    const observer = new ResizeObserver(resize)
    observer.observe(root)
    resize()
    if (jumpingRef.current) wake()

    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
      frame = 0
      wakeRef.current = () => undefined
    }
  }, [])

  useEffect(() => {
    jumpingRef.current = jumping
    wakeRef.current()
  }, [jumping])

  return (
    <div ref={rootRef} className={jumping ? 'space is-jumping' : 'space'} aria-hidden="true">
      <canvas ref={starsRef} className="space-stars" />
      <canvas ref={planetRef} className="space-planet" />
    </div>
  )
}
