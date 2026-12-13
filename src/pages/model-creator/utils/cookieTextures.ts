import * as THREE from 'three';
import type { Stroke } from '../types';

const SIZE = 768; // ~7.7px per mm: enough for 1mm grooves, and rebuilds stay well under 100ms
const PX = SIZE / 500; // texture pixels per drawing-canvas pixel
const DRAWING_MM = 100; // the 500px drawing canvas is 100mm wide

// Baked dough colours (sRGB): top surface and the bottom of a pressed groove.
const TOP: [number, number, number] = [184, 112, 56];
const GROOVE: [number, number, number] = [112, 58, 24];

/**
 * Turns a height field (1 = surface, 0 = deepest; row 0 = top of the image) into a
 * tangent-space normal map. +u is right and +v is up, as three.js samples it.
 */
export function heightToNormalMap(height: Float32Array, size: number, strength: number): Uint8ClampedArray {
    const out = new Uint8ClampedArray(size * size * 4);
    for (let y = 0; y < size; y++) {
        const up = Math.max(y - 1, 0) * size;
        const down = Math.min(y + 1, size - 1) * size;
        for (let x = 0; x < size; x++) {
            const row = y * size;
            const nx = (height[row + Math.max(x - 1, 0)] - height[row + Math.min(x + 1, size - 1)]) * strength;
            const ny = (height[down + x] - height[up + x]) * strength;
            const len = Math.hypot(nx, ny, 1);
            const i = (row + x) * 4;
            out[i] = (nx / len * 0.5 + 0.5) * 255;
            out[i + 1] = (ny / len * 0.5 + 0.5) * 255;
            out[i + 2] = (1 / len * 0.5 + 0.5) * 255;
            out[i + 3] = 255;
        }
    }
    return out;
}

const makeCanvas = () => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SIZE;
    return canvas;
};

// Soft value noise: random grey cells scaled up with bilinear smoothing.
function dough(): Float32Array {
    const canvas = makeCanvas();
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, SIZE, SIZE);
    for (const [cells, alpha] of [[24, 0.6], [96, 0.35], [320, 0.25], [900, 0.12]] as const) {
        const small = document.createElement('canvas');
        small.width = small.height = cells;
        const sctx = small.getContext('2d')!;
        const img = sctx.createImageData(cells, cells);
        for (let i = 0; i < img.data.length; i += 4) {
            const v = 255 * Math.random();
            img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
            img.data[i + 3] = 255;
        }
        sctx.putImageData(img, 0, 0);
        ctx.globalAlpha = alpha;
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(small, 0, 0, SIZE, SIZE);
    }
    // Small pores where gas bubbles opened during baking. Drawn unfiltered, then blurred once:
    // a canvas filter on each of the 900 fills takes seconds.
    const pores = makeCanvas();
    const pctx = pores.getContext('2d')!;
    pctx.fillStyle = '#000';
    for (let i = 0; i < 900; i++) {
        pctx.beginPath();
        pctx.arc(Math.random() * SIZE, Math.random() * SIZE, 0.8 + Math.random() * 1.8, 0, Math.PI * 2);
        pctx.fill();
    }
    ctx.globalAlpha = 0.35;
    ctx.filter = 'blur(1px)';
    ctx.drawImage(pores, 0, 0);
    const data = ctx.getImageData(0, 0, SIZE, SIZE).data;
    const noise = new Float32Array(SIZE * SIZE);
    for (let i = 0; i < noise.length; i++) noise[i] = data[i * 4] / 255;
    return noise;
}

// shortcut: one shared texture pair, redrawn on every build. Fine for the single 3D viewer;
// give each viewer its own pair if several cookie views are ever shown at once.
let shared: {
    grooves: CanvasRenderingContext2D;
    noise: Float32Array;
    albedo: CanvasRenderingContext2D;
    normal: CanvasRenderingContext2D;
    map: THREE.CanvasTexture;
    normalMap: THREE.CanvasTexture;
} | null = null;

function getShared() {
    if (shared) return shared;
    const albedoCanvas = makeCanvas();
    const normalCanvas = makeCanvas();
    // Cap UVs are world mm (x 0..100, y -100..0); map them onto the whole texture.
    const place = (tex: THREE.CanvasTexture) => {
        tex.repeat.set(1 / DRAWING_MM, 1 / DRAWING_MM);
        tex.offset.set(0, 1);
        tex.anisotropy = 4;
        return tex;
    };
    const map = place(new THREE.CanvasTexture(albedoCanvas));
    map.colorSpace = THREE.SRGBColorSpace;
    shared = {
        grooves: makeCanvas().getContext('2d', { willReadFrequently: true })!,
        noise: dough(),
        albedo: albedoCanvas.getContext('2d')!,
        normal: normalCanvas.getContext('2d')!,
        map,
        normalMap: place(new THREE.CanvasTexture(normalCanvas)),
    };
    return shared;
}

/**
 * Colour and normal maps for the top of the cookie: soft dough texture with the
 * detail strokes pressed in as rounded grooves. Strokes are in drawing-canvas pixels.
 */
export function getCookieTextures(details: Stroke[]): { map: THREE.Texture; normalMap: THREE.Texture } {
    const s = getShared();

    // Groove mask: white surface, strokes in black, blurred into a rounded profile.
    const g = s.grooves;
    g.filter = 'none';
    g.fillStyle = '#fff';
    g.fillRect(0, 0, SIZE, SIZE);
    g.filter = `blur(${Math.round(1.2 * PX)}px)`;
    g.strokeStyle = '#000';
    g.lineCap = 'round';
    g.lineJoin = 'round';
    for (const stroke of details) {
        if (stroke.points.length < 2) continue;
        g.lineWidth = stroke.width * 5 * PX; // 1mm = 5 drawing px
        g.beginPath();
        stroke.points.forEach((p, i) => (i === 0 ? g.moveTo(p.x * PX, p.y * PX) : g.lineTo(p.x * PX, p.y * PX)));
        g.stroke();
    }
    const mask = g.getImageData(0, 0, SIZE, SIZE).data;

    const height = new Float32Array(SIZE * SIZE);
    const albedo = s.albedo.createImageData(SIZE, SIZE);
    for (let i = 0; i < height.length; i++) {
        const surface = mask[i * 4] / 255; // 1 = untouched dough, 0 = groove centre
        const n = s.noise[i];
        height[i] = surface + (n - 0.5) * 0.12;
        const shade = 0.9 + 0.2 * n; // mottled bake
        for (let c = 0; c < 3; c++) {
            albedo.data[i * 4 + c] = (GROOVE[c] + (TOP[c] - GROOVE[c]) * surface) * shade;
        }
        albedo.data[i * 4 + 3] = 255;
    }
    s.albedo.putImageData(albedo, 0, 0);

    const normal = s.normal.createImageData(SIZE, SIZE);
    normal.data.set(heightToNormalMap(height, SIZE, 8));
    s.normal.putImageData(normal, 0, 0);

    s.map.needsUpdate = true;
    s.normalMap.needsUpdate = true;
    return { map: s.map, normalMap: s.normalMap };
}
