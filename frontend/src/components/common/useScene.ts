import { createContext, useContext, useEffect, useRef, useState } from 'react';

export const SceneSettings = createContext({ enabled: true, dark: false });

export interface SceneFrame {
  dark: boolean;
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  time: number;
  pointerX: number;
  pointerY: number;
}

interface Scene {
  draw: (frame: SceneFrame) => void;
  trail?: (x: number, y: number, time: number) => void;
}

// A scene's clock only advances while it is visible and motion is enabled.
export function useScene(createScene: () => Scene) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { enabled, dark } = useContext(SceneSettings);
  const [scene] = useState(createScene);
  const elapsed = useRef(0);
  const pointer = useRef({ x: 0, y: 0 });

  useEffect(() => {
    const element = canvas.current!;
    const ctx = element.getContext('2d');
    if (!ctx) return;

    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    let width = 0;
    let height = 0;
    let { x: pointerX, y: pointerY } = pointer.current;
    let targetX = 0;
    let targetY = 0;
    let frame = 0;
    let last = 0;
    let visible = true;

    const playing = () => enabled && !reduce.matches && visible && !document.hidden;

    function move(event: PointerEvent) {
      if (!playing() || !width || !height || event.pointerType === 'touch') return;
      const bounds = element.getBoundingClientRect();
      const x = event.clientX - bounds.left;
      const y = event.clientY - bounds.top;
      targetX = Math.max(-1, Math.min(1, 2 * x / width - 1));
      targetY = Math.max(-1, Math.min(1, 2 * y / height - 1));
      if (x >= 0 && x < width && y >= 0 && y < height) scene.trail?.(x, y, elapsed.current);
    }

    function resetPointer() {
      targetX = targetY = 0;
    }

    const draw = (now: number) => {
      const running = playing();
      if (running) frame = requestAnimationFrame(draw);
      if (last && now - last < 16 && running) return;
      const delta = last ? Math.min(64, now - last) / 1000 : 0;
      last = now;
      if (running) {
        elapsed.current += delta;
        const easing = 1 - Math.exp(-5 * delta);
        pointerX += (targetX - pointerX) * easing;
        pointerY += (targetY - pointerY) * easing;
      }
      ctx.clearRect(0, 0, width, height);
      scene.draw({ ctx, width, height, time: elapsed.current, pointerX, pointerY, dark });
    };

    function restart() {
      cancelAnimationFrame(frame);
      last = 0;
      if (visible && !document.hidden && width && height) draw(performance.now());
    }

    const resize = new ResizeObserver(() => {
      width = element.clientWidth;
      height = element.clientHeight;
      if (!width || !height) return;
      const ratio = Math.min(window.devicePixelRatio, 2);
      element.width = Math.round(width * ratio);
      element.height = Math.round(height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      restart();
    });
    const visibility = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      restart();
    });
    resize.observe(element);
    visibility.observe(element);
    reduce.addEventListener('change', restart);
    document.addEventListener('visibilitychange', restart);
    window.addEventListener('pointermove', move, { passive: true });
    document.documentElement.addEventListener('pointerleave', resetPointer);
    return () => {
      pointer.current = { x: pointerX, y: pointerY };
      cancelAnimationFrame(frame);
      resize.disconnect();
      visibility.disconnect();
      reduce.removeEventListener('change', restart);
      document.removeEventListener('visibilitychange', restart);
      window.removeEventListener('pointermove', move);
      document.documentElement.removeEventListener('pointerleave', resetPointer);
    };
  }, [enabled, dark, scene]);

  return canvas;
}
