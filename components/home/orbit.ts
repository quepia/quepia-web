const { sin, cos, PI } = Math;
// Trefoil centerline, rotated in 3D before projecting its circular sections.
function point(t: number, a: number, b: number) {
  const r = 1.44 + 0.63 * cos(3 * t);
  const u = r * cos(2 * t + 0.35),
    v = r * sin(2 * t + 0.35),
    w = 0.92 * sin(3 * t);
  const z = w * cos(a) - u * sin(a);
  return [
    u * cos(a) + w * sin(a),
    v * cos(b) - z * sin(b),
    v * sin(b) + z * cos(b),
  ];
}
const clamp = (n: number) => Math.min(1, Math.max(0, n));

const mix = (a: number, b: number, f: number) => a + (b - a) * f;
export function createOrbit(ctx: CanvasRenderingContext2D) {
  // Sample the brand outline once. Each ring contracts into one vertical slice.
  const mark = new Path2D(
    'M983.23,69.56c18.85,0,37.25-15.71,40.39-35.45,3.14-18.4-10.32-34.11-29.62-34.11s-37.7,15.71-40.84,34.11c-3.14,19.75,10.77,35.45,30.07,35.45ZM1180.23,103.66l-4.04,26.03c-14.36-17.95-37.25-28.27-66.86-28.27-47.25,0-90.28,28.41-111.5,73.87l11.43-71.63h-63.72l-8.34,52.26c-13.81-33.95-45.76-54.51-82.75-54.51-30.96,0-57.89,12.57-76.29,32.76l4.94-30.52h-63.27l-5.54,34.98c-18.94-26.61-50.49-42.16-86.46-42.16-42.85,0-77.57,17.54-101.46,44.46l5.95-37.28h-63.27l-17.95,112.19c-6.73,36.8-28.27,58.79-60.13,58.79-28.72,0-45.32-20.64-38.59-60.58l17.5-110.39h-50.8C302.14,46.83,250.58,7.19,188.43,7.19,93.29,7.19,16.56,79.44,2.2,168.75c-7.18,43.98,3.59,83.47,27.37,112.64,48.02,67.76,146.12,116.24,263.74,107.78l.13-58.41-43.21-17.38s18.94-18.36,37.91-50.4c7.9,42.57,40.03,65.08,75.88,65.08,32.31,0,57.44-12.56,74.94-34.55l-5.39,32.31h63.27l6.8-42.6c16.89,28.84,48.56,47.72,87.37,47.99,45.77.45,73.3-18.01,99.33-47.63l-32.01-27.76c-14.36,14.81-32.76,23.34-56.09,23.34-26.48,0-48.92-17.5-51.16-47.12h148.4l-32.62,205.98h63.27l22.89-143.6c12.12,20.64,35.45,33.66,65.52,33.66,41.33,0,76.52-18.81,99.21-50.3l-7.67,48.05h63.72l11.84-74.21c7.42,46.84,44.92,76.45,88.23,76.45,30.07,0,55.65-9.87,75.39-27.82l-4.04,25.58h49.59l48.69-222.14h-63.27ZM255.74,168.75c-8.08,52.06-55.65,94.69-108.15,94.69s-86.61-42.63-78.08-94.69c8.08-52.06,55.65-94.69,108.15-94.69s86.61,42.63,78.08,94.69ZM559.61,189.83c11.67-24.23,33.66-40.84,60.13-40.84s42.63,14.81,47.12,40.84h-107.25ZM878.23,214.96c-4.94,31.86-33.21,57.44-65.07,57.44s-52.51-25.58-47.57-57.44c4.94-31.86,34.1-57.44,65.52-57.44s52.06,25.58,47.12,57.44ZM1162.73,214.51c-5.38,33.66-35,59.24-67.31,59.24s-52.5-26.48-47.57-59.24c5.38-32.76,34.1-58.79,66.42-58.79s53.85,25.58,48.47,58.79Z',
  );
  const mask = document.createElement('canvas');
  mask.width = 340;
  mask.height = 120;
  const raster = mask.getContext('2d')!;
  raster.scale(340 / 1243.5, 340 / 1243.5);
  raster.fill(mark);
  const pixels = raster.getImageData(0, 0, 340, 120).data;
  const slices: number[][] = [];
  for (let col = 1; col < 340; col += 2) {
    let start = -1;
    for (let row = 0; row <= 120; row++) {
      if (pixels[(row * 340 + col) * 4 + 3] > 90) {
        if (start < 0) start = row;
      } else if (start >= 0) {
        slices.push([
          ((col - 170) * 800) / 340,
          (((start + row) / 2 - 60) * 800) / 340,
          ((row - start) * 400) / 340,
        ]);
        start = -1;
      }
    }
  }

  // The mask is only used to measure letter strokes. Render every section as a ring.
  const count = slices.length;
  const ease = (t: number) => {
    const p = clamp(t);
    return p * p * p * (10 + p * (-15 + 6 * p));
  };
  const palette = ctx.createLinearGradient(40, 0, 840, 0);
  palette.addColorStop(0, '#f16ad9');
  palette.addColorStop(0.43, '#ad8df6');
  palette.addColorStop(0.8, '#47d2e4');
  palette.addColorStop(1, '#82fff7');
  // Each pose describes the same ordered set of elliptical cross-sections.
  const sequence = [
    'knot',
    'sphere',
    'bloom',
    'logo',
    'infinity',
    'helix',
    'ribbon',
    'logo',
  ] as const;
  const beat = 4.5;
  type Shape = (typeof sequence)[number];
  type Ring = {
    u: number;
    v: number;
    w: number;
    angle: number;
    radius: number;
    width: number;
  };
  type Pose = (t: number, f: number, n: number) => Ring;
  function pose(name: Shape, time: number, x: number, y: number): Pose {
    const tilt = 0.48 + 0.23 * sin(time * 0.97) + x * 0.4,
      turn = time * 0.48 + y;
    const yaw = 0.16 * sin(time * 1.6) + x * 0.48;
    const a = 0.36 + 0.62 * sin(time * 0.83) + x,
      b = -0.32 + 0.52 * cos(time * 0.68) + y;
    const spin = time * 0.29 + x * 0.6;
    const roll = 0.34 * sin(time * 0.55) + y * 0.55;
    // Sweep a circular section along a space curve, using its tangent as the normal.
    function sweep(
      curve: (t: number, f: number) => number[],
      thickness: (t: number, f: number, w: number) => number,
    ): Pose {
      return (t, f) => {
        const [u, v, w] = curve(t, f),
          [p, q, r] = curve(t + 0.001, f + 0.001 / (2 * PI));
        const radius = thickness(t, f, w);
        return {
          u,
          v,
          w: w / 140,
          angle: Math.atan2(q - v, p - u),
          radius,
          width: (radius * Math.abs(r - w)) / Math.hypot(p - u, q - v, r - w),
        };
      };
    }
    switch (name) {
      case 'knot':
        return sweep(
          (t) => {
            const [u, v, w] = point(t, a, b);
            const scale = 141 / (1 - w * 0.065);
            return [u * scale, v * scale, w * 140];
          },
          (t, f, w) =>
            (141 * (0.66 + 0.09 * sin(3 * t + time * 1.6))) /
            (1 - (w * 0.065) / 140),
        );
      case 'sphere':
        return (t, f) => {
          const latitude = (f - 0.5) * PI,
            lift = 327 * sin(latitude),
            radius = 327 * cos(latitude);
          return {
            u: lift * cos(tilt) * cos(turn),
            v: lift * cos(tilt) * sin(turn),
            w: (lift * sin(tilt)) / 170,
            angle: turn,
            radius,
            width: radius * Math.abs(sin(tilt)),
          };
        };
      case 'bloom':
        return sweep(
          (t) => {
            const r = 218 + (87 + 19 * sin(time * 1.8)) * cos(5 * t);
            return [
              r * cos(t + spin),
              r * sin(t + spin) * cos(roll),
              108 * sin(5 * t + time * 0.8) + 70 * sin(t + spin) * sin(roll),
            ];
          },
          (t) => 62 + 15 * cos(5 * t + time),
        );
      case 'infinity':
        return sweep(
          (t) => {
            const u = 291 * sin(t),
              v = 150 * sin(2 * t);
            return [
              u * cos(roll) - v * sin(roll),
              v * cos(roll) + u * sin(roll),
              138 * cos(t) + 42 * sin(time + 3 * t),
            ];
          },
          (t) => 78 + 14 * sin(2 * t - time * 1.7),
        );
      case 'helix':
        return sweep(
          (t, f) => {
            const phase = 2.45 * t - time * 1.6;
            const u = 157 * cos(phase),
              v = 575 * (f - 0.5);
            return [
              u * cos(roll) - v * sin(roll),
              v * cos(roll) + u * sin(roll),
              157 * sin(phase),
            ];
          },
          (t, f) => 83 * Math.pow(Math.max(0, sin(PI * f)), 0.36) + 5,
        );
      case 'ribbon':
        return (t) => {
          const twist = t * 1.5 + time * 0.75 + x;
          const r = 233 + 26 * cos(3 * t + time);
          return {
            u: r * cos(t + spin),
            v: r * sin(t + spin) * cos(roll),
            w: 0.85 * sin(3 * t + time),
            angle: t + spin + twist,
            radius: 143,
            width: 28 + 17 * cos(2 * twist),
          };
        };
      case 'logo':
        return (t, f, n) => {
          const [lx, ly, lr] = slices[n];
          return {
            u: lx * cos(yaw),
            v: ly + lx * 0.025 * sin(time * 1.2),
            w: sin(t * 4 + time * 2) * 0.36 - (lx * sin(yaw)) / 100,
            angle: 0,
            radius: lr,
            width: Math.min(lr, 7 + 3 * sin(t * 4 + time * 2)),
          };
        };
    }
  }
  return function render(time: number, x: number, y: number) {
    const index = Math.floor(time / beat) % sequence.length;
    const from = sequence[index],
      to = sequence[(index + 1) % sequence.length];
    const start = pose(from, time, x, y),
      end = pose(to, time, x, y);
    const change = ease(((time % beat) - 1.95) / (beat - 1.95));
    const speed = 4 * change * (1 - change);
    const weight = (name: Shape) =>
      from === name ? 1 - change : to === name ? change : 0;
    const logo = weight('logo'),
      sphere = weight('sphere');
    const rings = [];
    for (let n = 0; n < count; n++) {
      const t = (n * 2 * PI) / count,
        f = n / (count - 1);
      const source = start(t, f, n);
      if (change === 0) {
        rings.push({ ...source, n, t });
        continue;
      }
      const target = end(t, f, n);
      const m = change + 0.24 * speed * (0.5 - f);
      // Interpolate symmetric radius matrices. This avoids angle jumps at ±π.
      const mean =
        mix(source.radius + source.width, target.radius + target.width, m) *
        0.5;
      const d1 = (source.radius - source.width) * (1 - m) * 0.5;
      const d2 = (target.radius - target.width) * m * 0.5;
      const dx = d1 * cos(2 * source.angle) + d2 * cos(2 * target.angle);
      const dy = d1 * sin(2 * source.angle) + d2 * sin(2 * target.angle);
      const delta = Math.hypot(dx, dy);
      rings.push({
        n,
        t,
        u: mix(source.u, target.u, m),
        v: mix(source.v, target.v, m),
        w: mix(source.w, target.w, m),
        angle: 0.5 * Math.atan2(dy, dx),
        width: Math.max(0, mean - delta),
        radius: mean + delta,
      });
    }
    ctx.clearRect(0, 0, 880, 880);
    rings.sort((i, j) => i.w - j.w);
    for (const { n, u, v, w, angle, width, radius, t } of rings) {
      const g = ctx.createLinearGradient(
        440 + u - radius,
        440 + v - radius * 0.65,
        440 + u + radius,
        440 + v + radius * 0.65,
      );
      g.addColorStop(0, '#a3fffb');
      g.addColorStop(0.18, '#19c9cf');
      g.addColorStop(0.39, '#235074');
      g.addColorStop(0.58, '#723c99');
      g.addColorStop(0.84, '#f65ddd');
      g.addColorStop(1, '#ffc3f6');
      ctx.beginPath();
      ctx.ellipse(440 + u, 440 + v, width, radius, angle, 0, 2 * PI);
      const density = n % 2 ? 1 - sphere : 1;
      ctx.globalAlpha = density;
      ctx.fillStyle =
        'rgba(7,6,19,' +
        (0.23 - 0.17 * sphere + 0.15 * logo) * (1 - 0.84 * speed) +
        ')';
      ctx.fill();
      const light = clamp(0.69 + w * 0.19 + 0.12 * sin(t * 9 + time * 2));
      ctx.globalAlpha = density * light * (1 - logo);
      ctx.strokeStyle = g;
      ctx.lineWidth = 2;
      ctx.stroke();
      if (logo > 0) {
        ctx.globalAlpha = logo * (0.85 + 0.13 * cos(t * 6 - time * 1.8));
        ctx.strokeStyle = palette;
        ctx.lineWidth = 2.25;
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
  };
}
