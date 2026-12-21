import { useEffect, useRef } from 'react';
import { subscribeSparkBursts, type SparkBurstEvent } from '../lib/sparks';

interface SparkParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  rotation: number;
  vr: number;
  life: number;
  maxLife: number;
  color: string;
  shape: 'square' | 'diamond' | 'rect';
}

const SPARK_COLORS = ['#C81D1A', '#C81D1A', '#E02420', '#FFFFFF', '#6B0B0A'];

export function SparkBurstOverlay() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const prefersReduced = Boolean(
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
    );
    if (prefersReduced) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let particles: SparkParticle[] = [];
    let rafId: number | null = null;
    let lastTime = 0;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = window.innerWidth;
      const h = window.innerHeight;
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize, { passive: true });

    const spawnBurst = (evt: SparkBurstEvent) => {
      const count = evt.intensity === 'strong' ? 18 : evt.intensity === 'subtle' ? 8 : 13;
      const speedScale = evt.intensity === 'strong' ? 1.25 : evt.intensity === 'subtle' ? 0.72 : 1;

      for (let i = 0; i < count; i++) {
        const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.45;
        const speed = (110 + Math.random() * 210) * speedScale;
        const maxLife = 0.28 + Math.random() * 0.2; // Crisp 0.28s–0.48s burst
        const shapeRoll = Math.random();
        particles.push({
          x: evt.x,
          y: evt.y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          size: evt.intensity === 'strong' ? 3 + Math.random() * 4.5 : 2.5 + Math.random() * 3.5,
          rotation: Math.random() * Math.PI * 2,
          vr: (Math.random() - 0.5) * 14,
          life: maxLife,
          maxLife,
          color: SPARK_COLORS[Math.floor(Math.random() * SPARK_COLORS.length)],
          shape: shapeRoll < 0.45 ? 'square' : shapeRoll < 0.8 ? 'diamond' : 'rect',
        });
      }

      // Cap total concurrent particles so mobile stays locked at 60fps
      if (particles.length > 140) {
        particles = particles.slice(-140);
      }

      if (rafId === null) {
        lastTime = performance.now();
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);

      const next: SparkParticle[] = [];
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        p.life -= dt;
        if (p.life <= 0) continue;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        // Crisp air drag + subtle downward flick
        p.vx *= 0.89;
        p.vy = p.vy * 0.89 + 140 * dt;
        p.rotation += p.vr * dt;

        const alpha = Math.max(0, p.life / p.maxLife);
        const scale = 0.4 + 0.6 * alpha;
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.shape === 'diamond' ? p.rotation + Math.PI / 4 : p.rotation);
        ctx.fillStyle = p.color;
        const s = p.size * scale;
        if (p.shape === 'rect') {
          ctx.fillRect(-s * 1.1, -s * 0.45, s * 2.2, s * 0.9);
        } else {
          ctx.fillRect(-s * 0.5, -s * 0.5, s, s);
        }
        ctx.restore();
        next.push(p);
      }

      particles = next;
      if (particles.length > 0) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
        rafId = null;
      }
    };

    const unsub = subscribeSparkBursts(spawnBurst);

    // Auto-burst on any element opted in via data-spark or interactive movie/player/play buttons
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (!target) return;
      const sparkEl = target.closest(
        '[data-spark], [data-tcd-control], [data-movie-card], button',
      );
      if (!sparkEl) return;
      const explicit = sparkEl.getAttribute('data-spark');
      if (explicit === 'off') return;
      if (sparkEl.hasAttribute('data-spark')) {
        spawnBurst({
          x: e.clientX,
          y: e.clientY,
          intensity: explicit === 'strong' ? 'strong' : explicit === 'subtle' ? 'subtle' : 'normal',
        });
      } else if (sparkEl.hasAttribute('data-movie-card') || sparkEl.hasAttribute('data-tcd-control')) {
        spawnBurst({ x: e.clientX, y: e.clientY, intensity: 'normal' });
      }
    };
    window.addEventListener('pointerdown', onPointerDown, { passive: true });

    return () => {
      unsub();
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointerdown', onPointerDown);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-[120]"
    />
  );
}
