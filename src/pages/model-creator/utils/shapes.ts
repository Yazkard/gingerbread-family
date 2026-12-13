import type { Point2D } from '../types';
import { smoothPathChaikin } from './extrusionUtils';

export type PresetShapeId = 'gingerbreadMan' | 'circle' | 'heart' | 'star';

const CENTER = 250;

// Shift points so their bounding box is centered on the 500px canvas, then close the ring.
const centerAndClose = (pts: Point2D[]): Point2D[] => {
    const xs = pts.map(p => p.x);
    const ys = pts.map(p => p.y);
    const dx = CENTER - (Math.min(...xs) + Math.max(...xs)) / 2;
    const dy = CENTER - (Math.min(...ys) + Math.max(...ys)) / 2;
    const out = pts.map(p => ({ x: p.x + dx, y: p.y + dy }));
    out.push({ ...out[0] });
    return out;
};

const ring = (count: number, fn: (t: number, i: number) => Point2D): Point2D[] =>
    Array.from({ length: count }, (_, i) => fn((i / count) * Math.PI * 2, i));

// Right half of a gingerbread man as (offset from center, y), top of head to crotch.
const MAN_RIGHT_HALF: [number, number][] = [
    [0, 60], [30, 68], [52, 90], [60, 120], [52, 150], [30, 172], [28, 182],
    [70, 190], [130, 200], [160, 215], [172, 240], [160, 265], [110, 262], [80, 265],
    [85, 320], [125, 420], [130, 445], [110, 460], [80, 458], [50, 400], [0, 360],
];

const gingerbreadMan = (): Point2D[] => {
    const right = MAN_RIGHT_HALF.map(([dx, y]) => ({ x: CENTER + dx, y }));
    // Mirror without repeating the centerline points (first and last).
    const left = MAN_RIGHT_HALF.slice(1, -1).reverse().map(([dx, y]) => ({ x: CENTER - dx, y }));
    return centerAndClose(smoothPathChaikin([...right, ...left], 2).slice(0, -1));
};

export const PRESET_SHAPES: Record<PresetShapeId, Point2D[]> = {
    gingerbreadMan: gingerbreadMan(),
    circle: centerAndClose(ring(64, t => ({ x: 190 * Math.cos(t), y: 190 * Math.sin(t) }))),
    // The raw curve has a 0° bottom tip that the cutter wall can't follow; Chaikin rounds it.
    heart: centerAndClose(smoothPathChaikin(ring(72, t => ({
        x: 12 * 16 * Math.sin(t) ** 3,
        y: -12 * (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)),
    })), 2).slice(0, -1)),
    star: centerAndClose(ring(10, (t, i) => {
        const r = i % 2 === 0 ? 200 : 85;
        return { x: r * Math.cos(t - Math.PI / 2), y: r * Math.sin(t - Math.PI / 2) };
    })),
};
