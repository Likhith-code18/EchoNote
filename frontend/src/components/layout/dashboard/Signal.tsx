import { useScene, type SceneFrame } from '../../common/useScene';

const circle = Math.PI * 2;

function glint(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, size);
  ctx.fillStyle = '#fff';
  ctx.globalAlpha = 0.95;
  ctx.beginPath();
  ctx.moveTo(0, -1);
  for (let i = 0; i < 4; i++) {
    ctx.quadraticCurveTo(0.1, -0.1, 1, 0);
    ctx.rotate(Math.PI / 2);
  }
  ctx.fill();
  ctx.restore();
}

function drawTides({ ctx, width, height, time, pointerX, pointerY, dark }: SceneFrame) {
  // Phase-shifted rows of points fold into a pair of translucent sound waves.
  const amplitude = Math.min(height * 0.37, width * 0.18);
  const step = Math.max(width < 600 ? 4 : 5, width / 270);
  const middle = height * 0.55;
  const drift = 0.55 * Math.sin(time * 0.52) + pointerX * 0.68;
  for (let sheet = 0; sheet < 2; sheet++) {
    const rows = sheet ? 19 : 27;
    const direction = sheet ? -1 : 1;
    for (let row = 0; row < rows; row++) {
      const depth = row / (rows - 1);
      const phase = time * 0.48 * direction + depth * 1.7;
      const size = 1.24 + (1 - depth) * 0.9;
      const swell = 0.59 + 0.12 * Math.sin(phase);
      ctx.fillStyle = dark ? (sheet ? '#45bfff' : '#689aff') : (sheet ? '#379bff' : '#356fff');
      const opacity = sheet ? 0.26 : 0.4;
      ctx.globalAlpha = opacity * (dark ? 1.65 : 1) * (1 - depth * 0.78);
      const heightAt = (u: number) => {
        const edge = Math.pow(Math.abs(u * 2 - 1), 0.56);
        const wave = Math.sin(u * 10.8 + 0.5 + drift + depth * 1.35 + sheet * 2.3)
          * swell
          + Math.cos(u * 19.2 - phase + sheet * 2.7) * 0.19
          + (depth - 0.5) * 0.96;
        return middle + amplitude * (edge * wave + pointerY * (1 - edge) * 0.36);
      };
      for (let x = -step + (row % 2) * step / 2; x <= width + step; x += step) {
        ctx.fillRect(x, heightAt(x / width), size, size);
      }
      if (row === 0 || row === 8) {
        const progress = (time * (0.075 + sheet * 0.025) + row / 16 + 0.09) % 1;
        const position = sheet ? 1 - progress : progress;
        const sparkle = 5 + 2 * Math.sin(phase * 5);
        glint(ctx, width * position, heightAt(position), sparkle);
      }
    }
  }
  ctx.globalAlpha = 1;
}

function drawOrb({ ctx, width, height, time, pointerX, pointerY, dark }: SceneFrame) {
  const radius = Math.min(height * 0.36, width * 0.24);
  const x = width / 2 + pointerX * radius * 0.09;
  const y = height * 0.47 + radius * (0.032 * Math.sin(time * 1.65) + pointerY * 0.065);
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(radius / 100, radius / 100);

  const disk = (size: number, fill: CanvasGradient | string) => {
    ctx.beginPath();
    ctx.arc(0, 0, size, 0, circle);
    ctx.fillStyle = fill;
    ctx.fill();
  };
  const glow = (x: number, y: number, size: number, color: string) => {
    const gradient = ctx.createRadialGradient(x, y, 0, x, y, size);
    gradient.addColorStop(0, color);
    gradient.addColorStop(1, color.slice(0, 7) + '00');
    ctx.fillStyle = gradient;
    ctx.fillRect(x - size, y - size, size * 2, size * 2);
  };

  ctx.save();
  ctx.translate(0, 113 - 2 * Math.sin(time * 1.65));
  ctx.scale(1, 0.086);
  glow(0, 0, 100, dark ? '#4599ffa6' : '#2865ed46');
  ctx.restore();
  glow(0, 3, 131, dark ? '#34a4ffef' : '#3696ff86');

  const glass = ctx.createRadialGradient(-27, -48, 3, 0, 0, 101);
  glass.addColorStop(0, '#c3f3ff');
  glass.addColorStop(0.38, '#57caff');
  glass.addColorStop(0.75, '#1379fb');
  glass.addColorStop(0.9, '#1846ed');
  glass.addColorStop(0.967, '#4c99ff');
  glass.addColorStop(1, '#d3faff');
  disk(100, glass);
  ctx.beginPath();
  ctx.arc(0, 0, 99.3, 0, circle);
  ctx.clip();
  ctx.save();
  ctx.rotate(-0.27 + Math.sin(time * 0.62) * 0.13 + pointerX * 0.24);

  // Refracted light sweeps over the curved bands as the glass turns.
  const shift = 11 * Math.sin(time * 1.15) + pointerY * 16;
  const crest = ctx.createLinearGradient(-55, -56, 40, 70);
  crest.addColorStop(0, '#38cfff28');
  crest.addColorStop(0.45, '#0a73fff2');
  crest.addColorStop(1, '#182edc');
  ctx.beginPath();
  ctx.moveTo(-104, -18);
  ctx.bezierCurveTo(-20, -103 + shift, 28, 36, 102, -32 - shift);
  ctx.lineTo(117, 113);
  ctx.lineTo(-115, 113);
  ctx.fillStyle = crest;
  ctx.fill();

  const wave = ctx.createLinearGradient(-85, 24, 63, -22);
  wave.addColorStop(0, '#8bfaff');
  wave.addColorStop(0.22, '#47dfffaf');
  wave.addColorStop(0.63, '#008aff55');
  wave.addColorStop(1, '#66dcffb3');
  ctx.beginPath();
  ctx.moveTo(-108, 4 + shift);
  ctx.bezierCurveTo(-52, 103, 52, -72 + shift, 108, -29);
  ctx.bezierCurveTo(85, 21 - shift, -17, 103, -108, 42);
  ctx.fillStyle = wave;
  ctx.fill();

  const base = ctx.createLinearGradient(-15, 16, 7, 98);
  base.addColorStop(0, '#133ef33b');
  base.addColorStop(0.57, '#1d26dce0');
  base.addColorStop(0.86, '#516bff90');
  base.addColorStop(1, '#beefff');
  ctx.beginPath();
  ctx.moveTo(-117, 8);
  ctx.bezierCurveTo(-61, 14, -43, 96 - shift, 101, -13 + shift);
  ctx.lineTo(110, 110);
  ctx.lineTo(-114, 110);
  ctx.fillStyle = base;
  ctx.fill();

  for (let i = 0; i < 13; i++) {
    ctx.strokeStyle = i === 0 ? '#e1ffff95' : '#bdffff40';
    ctx.lineWidth = i === 0 ? 0.85 : 0.4;
    ctx.beginPath();
    ctx.moveTo(-102, 7 - i * 3);
    ctx.bezierCurveTo(-73, 87 + shift - i, 40, 71 - shift + 2 * i, 104, -37 + 2 * i);
    ctx.stroke();
  }
  ctx.restore();

  glow(-64, -43, 64, '#dbfaffb3');
  glow(57, 56, 43, '#448dff82');
  const rim = ctx.createRadialGradient(0, 0, 73, 0, 0, 100);
  rim.addColorStop(0, '#e2f7ff00');
  rim.addColorStop(0.65, '#a4ddff1f');
  rim.addColorStop(0.91, '#a2deff82');
  rim.addColorStop(1, '#ffffffea');
  disk(100, rim);
  ctx.rotate(pointerX * 0.38);
  const highlight = ctx.createLinearGradient(-24, -95, -10, -46);
  highlight.addColorStop(0, '#ffffffee');
  highlight.addColorStop(0.62, '#e4faff25');
  highlight.addColorStop(1, '#ffffff00');
  ctx.fillStyle = highlight;
  ctx.beginPath();
  ctx.ellipse(-12, -65, 66, 30, -0.17, 0, circle);
  ctx.fill();
  glow(-55, -67, 24, '#ffffffd9');
  glint(ctx, -55, -74, 3.5 + Math.sin(time * 1.75));
  glow(72, -18, 15, '#e2faff8c');
  ctx.lineCap = 'round';
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#ffffffda';
  ctx.beginPath();
  ctx.arc(0, 0, 93, 3.44, 4.43);
  ctx.stroke();
  ctx.strokeStyle = '#b7eeffcf';
  ctx.beginPath();
  ctx.arc(0, 0, 92, 0.42, 1.32);
  ctx.stroke();
  ctx.rotate(-pointerX * 0.38);

  // The idle waveform is a decorative brand mark, independent of audio input.
  ctx.translate(4 * pointerX, 4 * pointerY);
  ctx.strokeStyle = 'white';
  ctx.lineWidth = 7.4;
  const bars = [5, 16, 28, 12, 23, 11, 4];
  ctx.beginPath();
  bars.forEach((bar, i) => {
    const length = bar * (1 + 0.17 * Math.sin(time * 2.4 + i * 1.6));
    ctx.moveTo((i - 3) * 13, -length);
    ctx.lineTo((i - 3) * 13, length);
  });
  ctx.stroke();
  ctx.restore();
}

function createSignal() {
  return {
    draw(frame: SceneFrame) {
      drawTides(frame);
      drawOrb(frame);
    },
  };
}

export function Signal({ compact = false }: { compact?: boolean }) {
  const canvas = useScene(createSignal);
  return <canvas className={compact ? 'signal compact-signal' : 'signal'} ref={canvas} aria-hidden="true" />;
}
