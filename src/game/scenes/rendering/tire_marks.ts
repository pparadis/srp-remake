// The rubber a slingshot, a push past and a lock-up leave on the asphalt for the rest of the race (#388).
import type { TireMarkKind } from '../../race/race_session';
import { roadPath } from './road_path';

const STYLE: Record<TireMarkKind, { alpha: number; width: number }> = {
  slingshot: { alpha: 0.4, width: 2 },
  push: { alpha: 0.4, width: 2 },
  lockup: { alpha: 0.75, width: 3 }
};
/** From the middle of the car's way to each of the two lines. */
const HALF_TRACK = 5;

export interface PaintedMark {
  points: ReadonlyArray<{ x: number; y: number }>;
  kind: TireMarkKind;
}

/**
 * Paints a mark into the track's own picture (`ctx` in track units), so a race full of marks costs a frame what an
 * empty one does: a second picture laid over the track cost half as much CPU again in software WebGL.
 */
export function paintTireMark(ctx: CanvasRenderingContext2D, { points, kind }: PaintedMark) {
  const path = roadPath(points);
  const steps = points.length * 8;
  const line = Array.from({ length: steps + 1 }, (_step, i) => path.getPoint(i / steps));
  const { alpha, width } = STYLE[kind];
  ctx.strokeStyle = `rgba(8, 9, 12, ${alpha})`;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  for (const side of [-HALF_TRACK, HALF_TRACK]) {
    ctx.beginPath();
    line.forEach((p, i) => {
      const a = line[Math.max(0, i - 1)] ?? p;
      const b = line[Math.min(steps, i + 1)] ?? p;
      const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      ctx.lineTo(p.x - ((b.y - a.y) / length) * side, p.y + ((b.x - a.x) / length) * side);
    });
    ctx.stroke();
  }
}
