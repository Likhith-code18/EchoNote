import { useScene, type SceneFrame } from './useScene';

function snow() {
  const flakes = Array.from({ length: 156 }, (_, index) => ({
    x: Math.random(),
    y: Math.random(),
    size: 0.7 + Math.random() * 1.7,
    speed: 9 + Math.random() * 19,
    phase: index * 2.4,
  }));
  const drops: { x: number; y: number; start: number; drift: number; speed: number }[] = [];
  let lastDrop = -1;

  return {
    trail(x: number, y: number, time: number) {
      if (time - lastDrop < 0.02) return;
      lastDrop = time;
      for (let i = 0; i < 4; i++) {
        drops.push({
          x: x + Math.random() * 32 - 16,
          y: y + Math.random() * 9,
          start: time,
          drift: (Math.random() - 0.5) * 85,
          speed: 35 + Math.random() * 130,
        });
      }
    },

    draw({ ctx, width, height, time, pointerX, dark }: SceneFrame) {
      const count = Math.min(flakes.length, Math.ceil(width * height / 6450));
      for (let i = 0; i < count; i++) {
        const flake = flakes[i];
        const y = (flake.y * (height + 20) + time * flake.speed) % (height + 20) - 10;
        const x = flake.x * width + 14 * Math.sin(time * 0.74 + flake.phase) + pointerX * flake.size * 7;
        ctx.globalAlpha = (dark ? 0.34 : 0.6) + 0.23 * Math.sin(time * 1.2 + flake.phase);
        ctx.fillStyle = i % 3 ? '#ffffff' : '#73acffa8';
        ctx.beginPath();
        ctx.arc(x, y, flake.size, 0, Math.PI * 2);
        ctx.fill();
      }

      while (drops.length && time - drops[0].start >= 0.85) drops.shift();
      ctx.lineCap = 'round';
      for (const drop of drops) {
        const age = time - drop.start;
        const x = drop.x + age * drop.drift;
        const y = drop.y + age * (drop.speed + 130 * age);
        const length = 1 + age * drop.speed * 0.16;
        ctx.globalAlpha = (1 - age / 0.85) ** 1.2;
        ctx.strokeStyle = drop.speed > 92 ? '#4f96ff' : '#ffffff';
        ctx.lineWidth = drop.speed > 92 ? 1.6 : 3;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x - drop.drift * age * 0.06, y - length);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    },
  };
}

export function AmbientBackdrop() {
  const canvas = useScene(snow);
  return <canvas className="snowfall" aria-hidden="true" ref={canvas} />;
}
