import { useEffect, useRef, type CSSProperties } from 'react'
import heatUrl from '../assets/logo-heat.webp'
// En ligne (data:) : chargé depuis file://, un masque CSS tiré d'un fichier serait refusé.
import maskUrl from '../assets/logo-mask.webp?inline'
import logoUrl from '../assets/logo.webp'
import { fitCanvas } from './Space'

/**
 * Logo du serveur, au centre de la vue. Il arrive de près et recule dans l'espace, puis vit :
 * un reflet balaie le métal, la forge respire, des braises s'en détachent.
 * `stoked` attise le tout pendant le saut en hyperespace.
 *
 * Les trois calques (logo, incandescence, silhouette) sortent de tools/prepare-logo.py.
 */

interface Ember {
  x: number
  y: number
  vx: number
  vy: number
  size: number
  /** Âge et durée de vie, en secondes. */
  age: number
  life: number
  /** Phase du tremblement latéral. */
  phase: number
}

/** Le canvas des braises déborde du logo : elles montent au-dessus des lettres. */
const BLEED = { x: 0.06, top: 0.3, bottom: 0.04 }

/**
 * Foyers d'où partent les braises, en fraction du logo : l'emblème, puis les interstices
 * rougeoyants de « DARK REPUBLIC ».
 */
function spawnPoint(): { x: number; y: number } {
  if (Math.random() < 0.45) {
    const angle = Math.random() * Math.PI * 2
    const radius = 0.3 + Math.random() * 0.7
    return { x: 0.5 + Math.cos(angle) * 0.055 * radius, y: 0.79 + Math.sin(angle) * 0.13 * radius }
  }
  return { x: 0.07 + Math.random() * 0.86, y: 0.4 + Math.random() * 0.2 }
}

function Embers({ stoked }: { stoked: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const stokedRef = useRef(stoked)

  useEffect(() => {
    stokedRef.current = stoked
  }, [stoked])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    let width = 0
    let height = 0
    let ctx: CanvasRenderingContext2D | null = null
    let embers: Ember[] = []
    let frame = 0
    let last = performance.now()
    let debt = 0

    const spawn = () => {
      // Le logo occupe le canvas moins son débord.
      const logoW = width / (1 + BLEED.x * 2)
      const logoH = height / (1 + BLEED.top + BLEED.bottom)
      const point = spawnPoint()
      const scale = logoW / 760
      embers.push({
        x: logoW * (BLEED.x + point.x),
        y: logoH * (BLEED.top + point.y),
        vx: (Math.random() - 0.5) * 16 * scale,
        vy: -(14 + Math.random() * 34) * scale,
        size: (0.8 + Math.random() ** 2 * 1.8) * Math.max(scale, 0.7),
        age: 0,
        life: 1.8 + Math.random() * 2.8,
        phase: Math.random() * Math.PI * 2
      })
    }

    const step = (now: number) => {
      frame = requestAnimationFrame(step)
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      if (!ctx) return

      const boost = stokedRef.current ? 3.2 : 1
      debt += dt * 13 * boost
      while (debt >= 1) {
        debt -= 1
        if (embers.length < 160) spawn()
      }

      ctx.clearRect(0, 0, width, height)
      ctx.globalCompositeOperation = 'lighter'
      const alive: Ember[] = []
      for (const ember of embers) {
        ember.age += dt
        if (ember.age >= ember.life) continue
        alive.push(ember)
        const t = ember.age / ember.life
        // L'air chaud les emporte : elles accélèrent en montant et dérivent en tremblant.
        ember.vy -= 9 * dt * boost
        ember.x += (ember.vx + Math.sin(ember.phase + ember.age * 3.1) * 9) * dt
        ember.y += ember.vy * dt

        // Elles s'allument d'un coup, puis refroidissent : du jaune au rouge sombre.
        const glow = Math.min(1, ember.age * 6) * (1 - t) ** 1.4
        const green = Math.round(205 - 150 * t)
        const blue = Math.round(120 - 110 * Math.min(1, t * 1.6))
        const size = ember.size * (1 - t * 0.5)
        ctx.fillStyle = `rgba(255, ${green}, ${blue}, ${glow * 0.16})`
        ctx.beginPath()
        ctx.arc(ember.x, ember.y, size * 3.4, 0, Math.PI * 2)
        ctx.fill()
        ctx.fillStyle = `rgba(255, ${green}, ${blue}, ${glow})`
        ctx.beginPath()
        ctx.arc(ember.x, ember.y, size, 0, Math.PI * 2)
        ctx.fill()
      }
      embers = alive
    }

    const resize = () => {
      width = canvas.clientWidth
      height = canvas.clientHeight
      if (!width || !height) return
      ctx = fitCanvas(canvas, width, height)
      embers = []
    }
    const observer = new ResizeObserver(resize)
    observer.observe(canvas)
    resize()
    frame = requestAnimationFrame(step)

    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [])

  return <canvas ref={canvasRef} className="logo-embers" />
}

export function ServerLogo({ name, stoked = false }: { name: string; stoked?: boolean }) {
  const style = {
    '--logo-mask': `url("${maskUrl}")`,
    '--bleed-x': `${-BLEED.x * 100}%`,
    '--bleed-top': `${-BLEED.top * 100}%`,
    '--bleed-bottom': `${-BLEED.bottom * 100}%`
  } as CSSProperties

  return (
    <h1 className={stoked ? 'logo is-stoked' : 'logo'} style={style}>
      <img className="logo-art" src={logoUrl} alt={name} draggable={false} />
      <img className="logo-heat" src={heatUrl} alt="" aria-hidden="true" draggable={false} />
      <span className="logo-sheen" aria-hidden="true" />
      <Embers stoked={stoked} />
    </h1>
  )
}
