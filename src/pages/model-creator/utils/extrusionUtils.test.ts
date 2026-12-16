import { describe, it, expect } from 'vitest';
import {
    isPointNear,
    calculateCentroid,
    normalizeStrokes,
    isPointInPolygon,
    clipPathToPolygon,
    getOffsetPoints,
    resolvePathSelfIntersections,
    createExtrudedGeometry,
    createRibbonGeometry,
    createInsetFillGeometry,
    smoothStroke,
    pathThroughNodes,
    distanceToSegment,
} from './extrusionUtils';
import { PRESET_SHAPES } from './shapes';
import { heightToNormalMap } from './cookieTextures';

// ─── heightToNormalMap ──────────────────────────────────────────────────────

describe('heightToNormalMap', () => {
    const size = 4;
    const pixel = (map: Uint8ClampedArray, x: number, y: number) => Array.from(map.slice((y * size + x) * 4, (y * size + x) * 4 + 3));

    it('points straight up on flat dough', () => {
        const map = heightToNormalMap(new Float32Array(size * size).fill(1), size, 8);
        expect(pixel(map, 1, 1)).toEqual([128, 128, 255]);
    });

    it('tilts away from a slope rising to the right (+u)', () => {
        const h = new Float32Array(size * size).map((_, i) => (i % size) / size);
        const [r, , b] = pixel(heightToNormalMap(h, size, 8), 1, 1);
        expect(r).toBeLessThan(128);
        expect(b).toBeLessThan(255);
    });

    it('tilts away from a slope rising towards the top row (+v)', () => {
        const h = new Float32Array(size * size).map((_, i) => 1 - Math.floor(i / size) / size);
        const [, g] = pixel(heightToNormalMap(h, size, 8), 1, 1);
        expect(g).toBeLessThan(128);
    });
});
import type { Point2D } from '../types';

// ─── smoothStroke ───────────────────────────────────────────────────────────

describe('smoothStroke', () => {
    const zigzag: Point2D[] = Array.from({ length: 20 }, (_, i) => ({ x: i * 10, y: i % 2 === 0 ? 0 : 10 }));
    const amplitude = (pts: Point2D[]) =>
        Math.max(...pts.slice(2, -2).map(p => p.y)) - Math.min(...pts.slice(2, -2).map(p => p.y));

    it('keeps the point count of an open path', () => {
        expect(smoothStroke(zigzag, false)).toHaveLength(zigzag.length);
    });

    it('keeps the endpoints of an open path', () => {
        const out = smoothStroke(zigzag, false);
        expect(out[0]).toEqual(zigzag[0]);
        expect(out[out.length - 1]).toEqual(zigzag[zigzag.length - 1]);
    });

    it('reduces jitter', () => {
        expect(amplitude(smoothStroke(zigzag, false))).toBeLessThan(amplitude(zigzag));
    });

    it('keeps a closed path closed with the same point count', () => {
        const closed = [...zigzag, { ...zigzag[0] }];
        const out = smoothStroke(closed, true);
        expect(out).toHaveLength(closed.length);
        expect(out[out.length - 1]).toEqual(out[0]);
    });

    it('returns short paths unchanged', () => {
        const two = [{ x: 0, y: 0 }, { x: 5, y: 5 }];
        expect(smoothStroke(two, false)).toBe(two);
    });
});

// ─── pathThroughNodes ───────────────────────────────────────────────────────

describe('pathThroughNodes', () => {
    const square: Point2D[] = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];
    const hasNode = (pts: Point2D[], n: Point2D) => pts.some(p => isPointNear(p, n, 1e-6));
    const curveThroughNodes = (pts: Point2D[], closed: boolean, steps?: number) =>
        pathThroughNodes(pts, pts.map(() => true), closed, steps);

    it('passes through every node of an open path', () => {
        const out = curveThroughNodes(square, false);
        square.forEach(n => expect(hasNode(out, n)).toBe(true));
        expect(out[0]).toEqual(square[0]);
        expect(out[out.length - 1]).toEqual(square[3]);
    });

    it('rounds the corners between nodes', () => {
        const out = curveThroughNodes(square, false, 8);
        expect(out).toHaveLength(3 * 8 + 1);
        // midpoint of the right edge bulges outward instead of staying on x=100
        expect(out[8 + 4].x).toBeGreaterThan(100);
    });

    it('keeps a closed path closed and passes through all nodes', () => {
        const out = curveThroughNodes([...square, { ...square[0] }], true, 8);
        expect(out).toHaveLength(4 * 8 + 1);
        expect(out[out.length - 1]).toEqual(out[0]);
        square.forEach(n => expect(hasNode(out, n)).toBe(true));
    });

    it('returns two-node paths unchanged', () => {
        const two = square.slice(0, 2);
        expect(curveThroughNodes(two, false)).toBe(two);
    });

    it('keeps straight segments straight and curves only the flagged ones', () => {
        // closed square: top straight, right curved, bottom straight, left (closing) curved
        const out = pathThroughNodes(square, [false, true, false, true], true, 8);
        expect(out).toHaveLength(1 + 8 + 1 + 8 + 1);
        expect(out.slice(0, 2)).toEqual(square.slice(0, 2)); // straight top: just its two corners
        expect(out[1 + 4].x).toBeGreaterThan(100);           // right arc bulges outward
        expect(out[1 + 8 + 1 + 4].x).toBeLessThan(0);         // closing arc bulges outward
        expect(out[out.length - 1]).toEqual(square[0]);
    });
});

// ─── distanceToSegment ──────────────────────────────────────────────────────

describe('distanceToSegment', () => {
    const a = { x: 0, y: 0 };
    const b = { x: 10, y: 0 };

    it('is 0 for a point on the segment', () => {
        expect(distanceToSegment({ x: 5, y: 0 }, a, b)).toBe(0);
    });

    it('is the perpendicular distance beside the segment', () => {
        expect(distanceToSegment({ x: 5, y: 3 }, a, b)).toBe(3);
    });

    it('measures to the nearest endpoint past the end', () => {
        expect(distanceToSegment({ x: 13, y: 4 }, a, b)).toBe(5);
    });

    it('handles a zero-length segment', () => {
        expect(distanceToSegment({ x: 3, y: 4 }, a, a)).toBe(5);
    });
});

// ─── PRESET_SHAPES ──────────────────────────────────────────────────────────

describe('PRESET_SHAPES', () => {
    const segmentsCross = (a: Point2D, b: Point2D, c: Point2D, d: Point2D) => {
        const cr = (p: Point2D, q: Point2D, r: Point2D) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
        return cr(a, b, c) * cr(a, b, d) < 0 && cr(c, d, a) * cr(c, d, b) < 0;
    };

    // Edges of the base ribbons (flange, wall, rim): if a ribbon's hole crosses its outer
    // contour, earcut drops the hole and the ribbon becomes a solid plate.
    it.each(Object.entries(PRESET_SHAPES))('%s gives non-crossing ribbon edges', (_, raw) => {
        const pts = resolvePathSelfIntersections(raw.map(p => ({ x: p.x * 0.2, y: -p.y * 0.2 })));
        for (const [inner, outer] of [[0.5, 3.5], [-0.5, 0.5], [-1.3, -0.5]]) {
            const a = resolvePathSelfIntersections(getOffsetPoints(pts, outer));
            const b = resolvePathSelfIntersections(getOffsetPoints(pts, inner));
            for (let i = 0; i < a.length - 1; i++) {
                for (let j = 0; j < b.length - 1; j++) {
                    expect(segmentsCross(a[i], a[i + 1], b[j], b[j + 1])).toBe(false);
                }
            }
        }
    });

    it.each(Object.entries(PRESET_SHAPES))('%s is closed and fits the 500px canvas', (_, pts) => {
        expect(pts.length).toBeGreaterThan(8);
        expect(pts[pts.length - 1]).toEqual(pts[0]);
        for (const p of pts) {
            expect(p.x).toBeGreaterThanOrEqual(0);
            expect(p.x).toBeLessThanOrEqual(500);
            expect(p.y).toBeGreaterThanOrEqual(0);
            expect(p.y).toBeLessThanOrEqual(500);
        }
    });
});

// ─── isPointNear ────────────────────────────────────────────────────────────

describe('isPointNear', () => {
    it('returns true when points are the same', () => {
        expect(isPointNear({ x: 0, y: 0 }, { x: 0, y: 0 })).toBe(true);
    });

    it('returns true when distance < default threshold (20)', () => {
        expect(isPointNear({ x: 0, y: 0 }, { x: 10, y: 0 })).toBe(true);
    });

    it('returns false when distance >= default threshold (20)', () => {
        expect(isPointNear({ x: 0, y: 0 }, { x: 20, y: 0 })).toBe(false);
    });

    it('respects custom threshold', () => {
        expect(isPointNear({ x: 0, y: 0 }, { x: 5, y: 0 }, 3)).toBe(false);
        expect(isPointNear({ x: 0, y: 0 }, { x: 5, y: 0 }, 10)).toBe(true);
    });

    it('works with diagonal distance', () => {
        // sqrt(3^2 + 4^2) = 5, threshold 6 → true
        expect(isPointNear({ x: 0, y: 0 }, { x: 3, y: 4 }, 6)).toBe(true);
        // threshold 4 → false
        expect(isPointNear({ x: 0, y: 0 }, { x: 3, y: 4 }, 4)).toBe(false);
    });
});

// ─── calculateCentroid ──────────────────────────────────────────────────────

describe('calculateCentroid', () => {
    it('returns (0,0) for an empty array', () => {
        expect(calculateCentroid([])).toEqual({ x: 0, y: 0 });
    });

    it('returns the point itself for a single point', () => {
        expect(calculateCentroid([{ x: 3, y: 7 }])).toEqual({ x: 3, y: 7 });
    });

    it('returns bounding-box center for a square', () => {
        const square: Point2D[] = [
            { x: 0, y: 0 },
            { x: 4, y: 0 },
            { x: 4, y: 4 },
            { x: 0, y: 4 },
        ];
        expect(calculateCentroid(square)).toEqual({ x: 2, y: 2 });
    });

    it('returns bounding-box center for a triangle', () => {
        const triangle: Point2D[] = [
            { x: 0, y: 0 },
            { x: 6, y: 0 },
            { x: 3, y: 4 },
        ];
        expect(calculateCentroid(triangle)).toEqual({ x: 3, y: 2 });
    });
});

// ─── normalizeStrokes ────────────────────────────────────────────────────────

describe('normalizeStrokes', () => {
    it('returns empty array unchanged', () => {
        expect(normalizeStrokes([])).toEqual([]);
    });

    it('centers first stroke so its bounding-box mid lands at (0,0)', () => {
        const strokes: Point2D[][] = [
            [
                { x: 2, y: 2 },
                { x: 6, y: 2 },
                { x: 6, y: 6 },
                { x: 2, y: 6 },
            ],
        ];
        // centroid of first stroke: x=(2+6)/2=4, y=(2+6)/2=4
        const result = normalizeStrokes(strokes);
        const centroidAfter = {
            x: Math.min(...result[0].map(p => p.x)) + (Math.max(...result[0].map(p => p.x)) - Math.min(...result[0].map(p => p.x))) / 2,
            y: Math.min(...result[0].map(p => p.y)) + (Math.max(...result[0].map(p => p.y)) - Math.min(...result[0].map(p => p.y))) / 2,
        };
        expect(centroidAfter.x).toBeCloseTo(0);
        expect(centroidAfter.y).toBeCloseTo(0);
    });

    it('applies the same offset to all strokes', () => {
        const strokes: Point2D[][] = [
            [{ x: 10, y: 10 }, { x: 20, y: 10 }],
            [{ x: 30, y: 30 }],
        ];
        // centroid of first stroke: x=15, y=10
        const result = normalizeStrokes(strokes);
        expect(result[1][0]).toEqual({ x: 30 - 15, y: 30 - 10 });
    });
});

// ─── isPointInPolygon ────────────────────────────────────────────────────────

describe('isPointInPolygon', () => {
    const square: Point2D[] = [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 10, y: 10 },
        { x: 0, y: 10 },
    ];

    it('returns true for a point clearly inside', () => {
        expect(isPointInPolygon({ x: 5, y: 5 }, square)).toBe(true);
    });

    it('returns false for a point clearly outside', () => {
        expect(isPointInPolygon({ x: 15, y: 5 }, square)).toBe(false);
        expect(isPointInPolygon({ x: -1, y: 5 }, square)).toBe(false);
    });

    it('handles a non-convex polygon', () => {
        // L-shaped polygon
        const lShape: Point2D[] = [
            { x: 0, y: 0 },
            { x: 4, y: 0 },
            { x: 4, y: 2 },
            { x: 2, y: 2 },
            { x: 2, y: 4 },
            { x: 0, y: 4 },
        ];
        expect(isPointInPolygon({ x: 1, y: 1 }, lShape)).toBe(true);
        expect(isPointInPolygon({ x: 3, y: 3 }, lShape)).toBe(false);
    });
});

// ─── clipPathToPolygon ───────────────────────────────────────────────────────

describe('clipPathToPolygon', () => {
    const square: Point2D[] = [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 10, y: 10 },
        { x: 0, y: 10 },
    ];

    it('returns empty array for a path with fewer than 2 points', () => {
        expect(clipPathToPolygon([{ x: 5, y: 5 }], square)).toEqual([]);
        expect(clipPathToPolygon([], square)).toEqual([]);
    });

    it('returns the full path when it lies completely inside the polygon', () => {
        const path: Point2D[] = [{ x: 2, y: 2 }, { x: 8, y: 2 }, { x: 8, y: 8 }];
        const result = clipPathToPolygon(path, square);
        expect(result).toHaveLength(1);
        expect(result[0]).toHaveLength(3);
    });

    it('returns empty when path lies completely outside the polygon', () => {
        const path: Point2D[] = [{ x: 15, y: 5 }, { x: 20, y: 5 }];
        const result = clipPathToPolygon(path, square);
        expect(result).toHaveLength(0);
    });

    it('clips a segment that crosses the polygon boundary', () => {
        // Path goes from outside (-5,5) to inside (5,5)
        const path: Point2D[] = [{ x: -5, y: 5 }, { x: 5, y: 5 }];
        const result = clipPathToPolygon(path, square);
        expect(result).toHaveLength(1);
        // First point should be near the boundary (x≈0)
        expect(result[0][0].x).toBeCloseTo(0);
        // Last point should be the inside endpoint
        expect(result[0][result[0].length - 1]).toEqual({ x: 5, y: 5 });
    });
});

// ─── getOffsetPoints ─────────────────────────────────────────────────────────

describe('getOffsetPoints', () => {
    it('returns empty array for fewer than 2 points', () => {
        expect(getOffsetPoints([], 1)).toEqual([]);
        expect(getOffsetPoints([{ x: 0, y: 0 }], 1)).toEqual([]);
    });

    it('offsets a horizontal line upward (positive distance)', () => {
        const line: Point2D[] = [{ x: 0, y: 0 }, { x: 10, y: 0 }];
        const result = getOffsetPoints(line, 2);
        expect(result).toHaveLength(2);
        // Left normal of rightward segment is (0,1), so offset = +2 in y
        result.forEach(p => expect(p.y).toBeCloseTo(2));
    });

    it('offsets a horizontal line downward (negative distance)', () => {
        const line: Point2D[] = [{ x: 0, y: 0 }, { x: 10, y: 0 }];
        const result = getOffsetPoints(line, -2);
        result.forEach(p => expect(p.y).toBeCloseTo(-2));
    });

    it('produces same number of points as input', () => {
        const line: Point2D[] = [
            { x: 0, y: 0 },
            { x: 5, y: 0 },
            { x: 10, y: 5 },
        ];
        expect(getOffsetPoints(line, 1)).toHaveLength(3);
    });

    it('keeps the inside corner of a sharp turn near the vertex', () => {
        // Sharp left turn at (10,0); left offset lies inside the turn.
        const path: Point2D[] = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 2 }];
        const result = getOffsetPoints(path, 1);
        expect(result).toHaveLength(3);
        // Set back from the tip (never past it, no needle): clamped to 2x the offset.
        expect(result[1].x).toBeLessThan(10);
        expect(Math.hypot(result[1].x - 10, result[1].y)).toBeLessThanOrEqual(2 + 1e-9);
    });

    it('rounds the outside of a sharp turn', () => {
        const path: Point2D[] = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 2 }];
        expect(getOffsetPoints(path, -1).length).toBeGreaterThan(3);
    });
});

// ─── resolvePathSelfIntersections ────────────────────────────────────────────

describe('resolvePathSelfIntersections', () => {
    it('returns short paths unchanged', () => {
        const path: Point2D[] = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }];
        expect(resolvePathSelfIntersections(path)).toEqual(path);
    });

    it('returns open paths unchanged', () => {
        const path: Point2D[] = [
            { x: 0, y: 0 },
            { x: 5, y: 5 },
            { x: 10, y: 0 },
            { x: 15, y: 5 },
        ];
        expect(resolvePathSelfIntersections(path)).toEqual(path);
    });

    it('returns a simple closed polygon unchanged', () => {
        // Square closed path — no self-intersections
        const path: Point2D[] = [
            { x: 0, y: 0 },
            { x: 10, y: 0 },
            { x: 10, y: 10 },
            { x: 0, y: 10 },
            { x: 0, y: 0 }, // closing point
        ];
        const result = resolvePathSelfIntersections(path);
        // Should still be a closed path with no crossings
        expect(result[0]).toEqual(result[result.length - 1]);
    });

    it('resolves a figure-eight self-intersection', () => {
        // Figure-eight: two loops sharing a crossing point at (5,5)
        // Loop 1: (0,0)→(10,0)→(10,10)→(0,10)→(0,0) with diagonal crossing
        // Simpler: bowtie shape where diagonals cross
        const bowtie: Point2D[] = [
            { x: 0, y: 0 },
            { x: 10, y: 10 },
            { x: 10, y: 0 },
            { x: 0, y: 10 },
            { x: 0, y: 0 }, // closing point
        ];
        const result = resolvePathSelfIntersections(bowtie);
        // Result should be a closed path without self-intersection
        expect(result[0]).toEqual(result[result.length - 1]);
        // And it should be shorter than the original (one loop removed)
        expect(result.length).toBeLessThan(bowtie.length);
    });
});

// ─── Three.js geometry functions ─────────────────────────────────────────────

describe('createExtrudedGeometry', () => {
    it('returns null for fewer than 3 points', () => {
        expect(createExtrudedGeometry([], 4)).toBeNull();
        expect(createExtrudedGeometry([{ x: 0, y: 0 }, { x: 1, y: 0 }], 4)).toBeNull();
    });

    it('returns geometry with vertices for a valid triangle', () => {
        const triangle: Point2D[] = [
            { x: 0, y: 0 },
            { x: 5, y: 0 },
            { x: 2.5, y: 5 },
        ];
        const geo = createExtrudedGeometry(triangle, 4);
        expect(geo).not.toBeNull();
        expect(geo!.attributes.position.count).toBeGreaterThan(0);
    });

    it('produces more vertices for a more complex polygon', () => {
        const triangle: Point2D[] = [
            { x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 5 },
        ];
        const square: Point2D[] = [
            { x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 5 }, { x: 0, y: 5 },
        ];
        const geoTri = createExtrudedGeometry(triangle, 4);
        const geoSq = createExtrudedGeometry(square, 4);
        expect(geoSq!.attributes.position.count).toBeGreaterThanOrEqual(
            geoTri!.attributes.position.count
        );
    });
});

describe('createRibbonGeometry', () => {
    it('returns null for fewer than 2 points', () => {
        expect(createRibbonGeometry([], 2, 4)).toBeNull();
        expect(createRibbonGeometry([{ x: 0, y: 0 }], 2, 4)).toBeNull();
    });

    it('returns geometry with vertices for a simple line', () => {
        const line: Point2D[] = [{ x: 0, y: 0 }, { x: 10, y: 0 }];
        const geo = createRibbonGeometry(line, 2, 4);
        expect(geo).not.toBeNull();
        expect(geo!.attributes.position.count).toBeGreaterThan(0);
    });

    it('handles offset parameter', () => {
        const line: Point2D[] = [{ x: 0, y: 0 }, { x: 10, y: 0 }];
        const geo = createRibbonGeometry(line, 2, 4, 1);
        expect(geo).not.toBeNull();
    });

    // Offsets of tight concave corners used to loop and get filled as wedges
    // (star: 5.7x the expected area, gingerbread man: 1.22x).
    // Ribbons used by the base: outer flange (offset 2, width 3), wall (0, 1), rim (-0.9, 0.8).
    // The rim of sharp shapes used to lose its hole and turn into a solid plate.
    it.each(Object.entries(PRESET_SHAPES).flatMap(([name, raw]) =>
        [[2, 3], [0, 1], [-0.9, 0.8]].map(([offset, width]) => [name, offset, width, raw] as const)
    ))('closed ribbon around %s (offset %d) has the expected area', (_, offset, width, raw) => {
        const pts = resolvePathSelfIntersections(raw.map(p => ({ x: p.x * 0.2, y: -p.y * 0.2 })));
        const geo = createRibbonGeometry(pts, width, 4, offset)!;
        const pos = geo.attributes.position;
        let capArea = 0;
        for (let i = 0; i < pos.count; i += 3) {
            if (pos.getZ(i) !== 0 || pos.getZ(i + 1) !== 0 || pos.getZ(i + 2) !== 0) continue;
            capArea += Math.abs(
                (pos.getX(i + 1) - pos.getX(i)) * (pos.getY(i + 2) - pos.getY(i)) -
                (pos.getX(i + 2) - pos.getX(i)) * (pos.getY(i + 1) - pos.getY(i))
            ) / 2;
        }
        const perimeter = pts.slice(1).reduce((s, p, i) => s + Math.hypot(p.x - pts[i].x, p.y - pts[i].y), 0);
        // Inner ribbons of sharp shapes are genuinely shorter than the outline (star rim: ~0.81).
        expect(capArea).toBeGreaterThan(perimeter * width * 0.75);
        expect(capArea).toBeLessThan(perimeter * width * 1.12);
    });
});

describe('createInsetFillGeometry', () => {
    it('returns null for fewer than 3 points', () => {
        expect(createInsetFillGeometry([], 1, 4)).toBeNull();
        expect(createInsetFillGeometry([{ x: 0, y: 0 }, { x: 1, y: 0 }], 1, 4)).toBeNull();
    });

    it('returns geometry with vertices for a valid polygon', () => {
        const square: Point2D[] = [
            { x: 0, y: 0 },
            { x: 10, y: 0 },
            { x: 10, y: 10 },
            { x: 0, y: 10 },
            { x: 0, y: 0 },
        ];
        const geo = createInsetFillGeometry(square, 1, 4);
        expect(geo).not.toBeNull();
        expect(geo!.attributes.position.count).toBeGreaterThan(0);
    });
});
