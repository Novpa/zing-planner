"use client";

/**
 * Tiny canvas confetti, no dependency. `burst` is a small pop where a task was ticked;
 * `confetti` rains over the whole page when a list is finished. Skipped for people who
 * prefer reduced motion.
 */
const COLORS = ["#6366f1", "#ec4899", "#f59e0b", "#10b981", "#0ea5e9", "#f97316"];

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  spin: number;
  angle: number;
}

const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function run(particles: Particle[], durationMs: number, gravity: number) {
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.cssText = "position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:100";
  const dpr = window.devicePixelRatio || 1;
  canvas.width = innerWidth * dpr;
  canvas.height = innerHeight * dpr;
  document.body.appendChild(canvas);
  const ctx = canvas.getContext("2d")!;
  ctx.scale(dpr, dpr);
  const start = performance.now();
  let last = start;

  const frame = (now: number) => {
    const dt = Math.min(32, now - last) / 16;
    last = now;
    const t = (now - start) / durationMs;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    ctx.globalAlpha = t > 0.7 ? 1 - (t - 0.7) / 0.3 : 1;
    for (const p of particles) {
      p.vy += gravity * dt;
      p.vx *= 0.99;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.angle += p.spin * dt;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.angle);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.6);
      ctx.restore();
    }
    if (t < 1) requestAnimationFrame(frame);
    else canvas.remove();
  };
  requestAnimationFrame(frame);
}

const rand = (min: number, max: number) => min + Math.random() * (max - min);
const pick = <T>(arr: T[]) => arr[Math.floor(Math.random() * arr.length)];

/** A small pop at a point (e.g. the checkbox that was just ticked). */
export function burst(x: number, y: number) {
  if (reducedMotion()) return;
  const particles = Array.from({ length: 14 }, () => {
    const angle = rand(0, Math.PI * 2);
    const speed = rand(2, 5);
    return { x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 2, size: rand(4, 7), color: pick(COLORS), spin: rand(-0.3, 0.3), angle: rand(0, Math.PI) };
  });
  run(particles, 700, 0.25);
}

/** Full-page confetti for finishing a list. */
export function confetti() {
  if (reducedMotion()) return;
  const particles = Array.from({ length: 140 }, () => ({
    x: rand(0, innerWidth),
    y: rand(-innerHeight * 0.3, -10),
    vx: rand(-1.5, 1.5),
    vy: rand(2, 5),
    size: rand(6, 11),
    color: pick(COLORS),
    spin: rand(-0.2, 0.2),
    angle: rand(0, Math.PI),
  }));
  run(particles, 2200, 0.08);
}
