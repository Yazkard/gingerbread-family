import * as THREE from 'three';
import React from 'react';
import type { Stroke } from '../types';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { createRibbonGeometry, createInsetFillGeometry, clipPathToPolygon, getOffsetPoints, resolvePathSelfIntersections, smoothPathChaikin } from './extrusionUtils';
import { getCookieTextures } from './cookieTextures';

export interface BuildGeometriesOptions {
    color: string;
    extrusionDepth: number;
    strokeWidth: number;
    outerExpansion: number;
    innerGap: number;
}

const DETAIL_RIM_CLEARANCE = 0.2; // mm, min gap between a detail's edge and the cutting rim

export function buildGeometries(strokes: Stroke[], options: BuildGeometriesOptions): { meshes: React.ReactElement[], geometries: THREE.BufferGeometry[], detailStartIndex: number } {
    if (strokes.length === 0 || strokes[0].points.length < 2) {
        return { meshes: [], geometries: [], detailStartIndex: 0 };
    }

    const { color, extrusionDepth: depth, strokeWidth, outerExpansion, innerGap } = options;

    const normalizedStrokes = strokes.map(s => ({
        ...s,
        points: s.points.map(p => ({ x: p.x * 0.2, y: -p.y * 0.2 }))
    }));

    const generatedGeometries: THREE.BufferGeometry[] = [];
    const generatedMeshes: React.ReactElement[] = [];

    // Scale factors: Input is in mm, scene is scaled 1.0
    const sWidth = strokeWidth;
    const sOuterExp = outerExpansion;
    const sInnerGap = innerGap;
    const sDepth = depth; // base plate thickness, 1mm = 1 unit
    const rimWidth = sWidth * 1.2;

    // --- STROKE 0 (The Main Base) ---
    const basePoints = resolvePathSelfIntersections(normalizedStrokes[0].points);

    // Determine winding order for offset directions (Y up space)
    const isCW = THREE.ShapeUtils.isClockWise(basePoints);

    // 1. Outer Flange (Attached to outside)
    if (sOuterExp > 0) {
        const baseOffset = (sWidth / 2) + (sOuterExp / 2);
        const signedOffset = isCW ? baseOffset : -baseOffset;

        const outerGeo = createRibbonGeometry(basePoints, sOuterExp, sDepth, signedOffset);
        if (outerGeo) {
            outerGeo.computeVertexNormals();
            generatedGeometries.push(outerGeo);
            generatedMeshes.push(
                React.createElement('mesh', { key: "base-outer", geometry: outerGeo, castShadow: true, receiveShadow: true },
                    React.createElement('meshStandardMaterial', { color: color, side: THREE.DoubleSide })
                )
            );
        }
    }

    // 2. Main Wall (The drawn line - base layer), widened inward so the cutting rim sits on it
    const wallGeo = createRibbonGeometry(basePoints, sWidth + rimWidth, sDepth, isCW ? -rimWidth / 2 : rimWidth / 2);
    if (wallGeo) {
        wallGeo.computeVertexNormals();
        generatedGeometries.push(wallGeo);
        generatedMeshes.push(
            React.createElement('mesh', { key: "base-wall", geometry: wallGeo, castShadow: true, receiveShadow: true },
                React.createElement('meshStandardMaterial', { color: color, side: THREE.DoubleSide })
            )
        );
    }

    // 3. Inner Fill & Boundary (for clipping)
    const insetAmount = (sWidth / 2) + rimWidth + sInnerGap;

    if (normalizedStrokes[0].points.length >= 3) {
        const fillGeo = createInsetFillGeometry(basePoints, insetAmount, sDepth);
        if (fillGeo) {
            fillGeo.computeVertexNormals();
            generatedGeometries.push(fillGeo);
            generatedMeshes.push(
                React.createElement('mesh', { key: "base-inner-fill", geometry: fillGeo, castShadow: true, receiveShadow: true },
                    React.createElement('meshStandardMaterial', { color: color, side: THREE.DoubleSide })
                )
            );
        }
    }

    // 4. Base Rim (Inner edge of outer base, junction of wall/flange)
    const rimOffset = (sWidth / 2) + (rimWidth / 2);
    const signedRimOffset = isCW ? -rimOffset : rimOffset;
    const rimGeo = createRibbonGeometry(basePoints, rimWidth, 8.0, signedRimOffset);
    if (rimGeo) {
        rimGeo.computeVertexNormals();
        const rimGeoExport = rimGeo.clone();
        rimGeoExport.translate(0, 0, sDepth);
        generatedGeometries.push(rimGeoExport);
        generatedMeshes.push(
            React.createElement('mesh', { key: "base-rim", geometry: rimGeo, position: [0, 0, sDepth], castShadow: true, receiveShadow: true },
                React.createElement('meshStandardMaterial', { color: '#ffffff', side: THREE.DoubleSide })
            )
        );
    }

    const detailStartIndex = generatedGeometries.length;

    // --- OTHER STROKES (Decorations) ---
    for (let i = 1; i < normalizedStrokes.length; i++) {
        const stroke = normalizedStrokes[i];
        const rawDetail = stroke.points;
        const sStrokeWidth = stroke.width;

        // Clip the centreline so the round-capped edge (half width out) stays DETAIL_RIM_CLEARANCE off the rim
        const detailInset = (sWidth / 2) + rimWidth + DETAIL_RIM_CLEARANCE + sStrokeWidth / 2;
        const detailBoundary = getOffsetPoints(basePoints, isCW ? -detailInset : detailInset);
        const clippedPaths = clipPathToPolygon(rawDetail, detailBoundary);

        clippedPaths.forEach((path, pathIndex) => {
            const ribbonGeo = createRibbonGeometry(path, sStrokeWidth, 3.0, 0);
            if (ribbonGeo) {
                ribbonGeo.computeVertexNormals();
                const ribbonGeoExport = ribbonGeo.clone();
                ribbonGeoExport.translate(0, 0, sDepth);
                generatedGeometries.push(ribbonGeoExport);
                generatedMeshes.push(
                    React.createElement('mesh', { key: `detail-${i}-${pathIndex}`, geometry: ribbonGeo, position: [0, 0, sDepth], castShadow: true, receiveShadow: true },
                        React.createElement('meshStandardMaterial', { color: '#ffffff', side: THREE.DoubleSide })
                    )
                );
            }
        });
    }

    return { meshes: generatedMeshes, geometries: generatedGeometries, detailStartIndex };
}

// Baked cookie, 8mm thick: a straight side band with puffed, rounded top and bottom edges.
const COOKIE_CORE = 3.5;   // straight part of the side
const COOKIE_ROUND = 2.25; // height of each rounded edge
const COOKIE_SPREAD = 1.5; // how far the rounded edge bulges past the cutter outline
const EDGE_COLOR = new THREE.Color('#6e3712'); // darker, more baked sides
const TOP_COLOR = new THREE.Color('#b87038');

export function buildCookieGeometries(strokes: Stroke[]): { meshes: React.ReactElement[] } {
    if (strokes.length === 0 || strokes[0].points.length < 3) {
        return { meshes: [] };
    }

    const basePoints = resolvePathSelfIntersections(strokes[0].points.map(p => ({ x: p.x * 0.2, y: -p.y * 0.2 })));
    // Chaikin rounds the corners the way dough spreads in the oven. Thin the result to
    // >= 0.5mm spacing: the bevel multiplies every outline point by ~14 layers.
    const chaikin = smoothPathChaikin(basePoints, 2);
    const smoothed = [chaikin[0]];
    for (const p of chaikin.slice(1, -1)) {
        const last = smoothed[smoothed.length - 1];
        if (Math.hypot(p.x - last.x, p.y - last.y) >= 0.5) smoothed.push(p);
    }
    smoothed.push(chaikin[chaikin.length - 1]); // keep the ring closed

    // The flat top keeps the cutter's shape; the rounded edge bulges COOKIE_SPREAD past it,
    // like dough spreading in the oven. (Insetting first instead would erase thin parts.)
    const shape = new THREE.Shape(smoothed.map(p => new THREE.Vector2(p.x, p.y)));
    let geo: THREE.BufferGeometry = new THREE.ExtrudeGeometry(shape, {
        depth: COOKIE_CORE,
        bevelEnabled: true,
        bevelThickness: COOKIE_ROUND,
        bevelSize: COOKIE_SPREAD,
        bevelSegments: 6,
    });
    geo.translate(0, 0, COOKIE_ROUND);
    geo = toCreasedNormals(geo, Math.PI / 3); // smooth rounded edge, no facets

    // Sides darken towards vertical, so the edge looks more baked than the top.
    const normals = geo.getAttribute('normal');
    const colors = new Float32Array(normals.count * 3);
    const c = new THREE.Color();
    for (let i = 0; i < normals.count; i++) {
        c.lerpColors(EDGE_COLOR, TOP_COLOR, Math.max(0, normals.getZ(i)) ** 2).toArray(colors, i * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    // ExtrudeGeometry groups: 0 = flat top/bottom caps, 1 = sides incl. the rounded edge.
    const { map, normalMap } = getCookieTextures(strokes.slice(1));
    const materials = [
        // Slight sheen, like gingerbread brushed with egg before baking
        new THREE.MeshStandardMaterial({ map, normalMap, roughness: 0.62 }),
        new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 }),
    ];

    return {
        meshes: [React.createElement('mesh', { key: 'cookie-body', geometry: geo, material: materials, castShadow: true, receiveShadow: true })],
    };
}
