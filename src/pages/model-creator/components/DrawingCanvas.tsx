import React, { useRef, useEffect, useImperativeHandle, useState } from 'react';
import { useTranslation } from '../../../i18n';
import type { Point2D, Stroke, BackgroundImage, DrawTool } from '../types';
import { distanceToSegment, pathThroughNodes, smoothStroke } from '../utils/extrusionUtils';
import './Board.css';

const ERASE_HIT_PX = 12;
const SNAP_PX = 25; // 5mm node spacing

const snap = (p: Point2D): Point2D => ({ x: Math.round(p.x / SNAP_PX) * SNAP_PX, y: Math.round(p.y / SNAP_PX) * SNAP_PX });
const samePoint = (a: Point2D, b: Point2D) => a.x === b.x && a.y === b.y;

export interface DrawingCanvasHandle {
    /** Removes the last segment of a line/arc stroke in progress; false when there is none. */
    undoNode: () => boolean;
}

interface DrawingCanvasProps {
    ref?: React.Ref<DrawingCanvasHandle>;
    strokes: Stroke[];
    onStrokesChange: (strokes: Stroke[]) => void;
    color: string;
    strokeWidth: number;
    detailStrokeWidth: number;
    backgroundImage: BackgroundImage | null;
    isMoveMode: boolean;
    isEraseMode: boolean;
    drawTool: DrawTool;
    onPendingNodesChange: (pending: boolean) => void;
    onBackgroundMove: (dx: number, dy: number) => void;
}

export const DrawingCanvas: React.FC<DrawingCanvasProps> = ({
    ref,
    strokes,
    onStrokesChange,
    color,
    strokeWidth,
    detailStrokeWidth,
    backgroundImage,
    isMoveMode,
    isEraseMode,
    drawTool,
    onPendingNodesChange,
    onBackgroundMove,
}) => {
    const { t } = useTranslation();
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [isDrawing, setIsDrawing] = useState(false);
    const [currentStroke, setCurrentStroke] = useState<Point2D[]>([]);
    const [dragStart, setDragStart] = useState<Point2D | null>(null);
    const [rawLoadedBgImage, setRawLoadedBgImage] = useState<HTMLImageElement | null>(null);
    const [hoverNode, setHoverNode] = useState<Point2D | null>(null);
    const CANVAS_SIZE = 500;
    const [strokeTool, setStrokeTool] = useState<DrawTool>(drawTool); // tool the pending stroke was started with
    // Node strokes: curvedSegs[i] says whether the segment from node i to i+1 is an arc,
    // so one stroke (also the outline) can mix lines and arcs as the tool is switched.
    const [curvedSegs, setCurvedSegs] = useState<boolean[]>([]);
    const nodeMode = drawTool !== 'free';
    const isOutline = strokes.length === 0;

    // Load background image when dataUrl changes
    const bgDataUrl = backgroundImage?.dataUrl;
    useEffect(() => {
        if (!bgDataUrl) return;
        const img = new Image();
        img.onload = () => setRawLoadedBgImage(img);
        img.src = bgDataUrl;
    }, [bgDataUrl]);

    // Derived: null when no background, stale image cleared automatically
    const loadedBgImage = backgroundImage ? rawLoadedBgImage : null;

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;

        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const css = getComputedStyle(canvas);
        const token = (name: string) => css.getPropertyValue(name).trim();

        // Clear canvas
        ctx.clearRect(0, 0, canvas.width, canvas.height);

        // Draw background image
        if (loadedBgImage && backgroundImage) {
            ctx.save();
            ctx.globalAlpha = backgroundImage.opacity;
            const drawWidth = loadedBgImage.naturalWidth * backgroundImage.scale;
            const drawHeight = loadedBgImage.naturalHeight * backgroundImage.scale;
            ctx.drawImage(
                loadedBgImage,
                backgroundImage.x - drawWidth / 2,
                backgroundImage.y - drawHeight / 2,
                drawWidth,
                drawHeight
            );
            ctx.restore();
        }

        // Draw grid lines
        ctx.strokeStyle = token('--wood-800');
        ctx.lineWidth = 1;
        for (let i = 0; i <= CANVAS_SIZE; i += 50) {
            ctx.beginPath();
            ctx.moveTo(i, 0);
            ctx.lineTo(i, CANVAS_SIZE);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(0, i);
            ctx.lineTo(CANVAS_SIZE, i);
            ctx.stroke();
        }

        // Draw visual boundary
        ctx.strokeStyle = token('--wood-600');
        ctx.setLineDash([5, 5]);
        ctx.strokeRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
        ctx.setLineDash([]);

        // Snap nodes
        if (nodeMode) {
            ctx.fillStyle = token('--wood-600');
            for (let x = 0; x <= CANVAS_SIZE; x += SNAP_PX) {
                for (let y = 0; y <= CANVAS_SIZE; y += SNAP_PX) {
                    ctx.fillRect(x - 1.5, y - 1.5, 3, 3);
                }
            }
        }

        // Helper to draw a stroke
        const drawStroke = (points: Point2D[], isOuter: boolean, isCurrent: boolean, width: number) => {
            if (points.length < 2) return;

            ctx.beginPath();
            ctx.moveTo(points[0].x, points[0].y);

            for (let i = 1; i < points.length; i++) {
                ctx.lineTo(points[i].x, points[i].y);
            }

            if (isOuter) {
                if (!isCurrent) {
                    ctx.closePath();
                    ctx.fillStyle = color;
                    ctx.globalAlpha = 0.3;
                    ctx.fill();
                    ctx.globalAlpha = 1.0;
                }
                ctx.lineWidth = 5; // 1mm Wall = 5px at 10cm/500px scale
                ctx.strokeStyle = color;
            } else {
                ctx.lineWidth = width * 5; // 1mm = 5px at 10cm/500px scale
                ctx.strokeStyle = token('--icing');
            }

            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            ctx.stroke();

            if (isCurrent && (isOuter || strokeTool !== 'free')) {
                ctx.beginPath();
                ctx.arc(points[0].x, points[0].y, 5, 0, Math.PI * 2);
                ctx.fillStyle = token('--juniper-500');
                ctx.fill();
            }
        };

        // Draw finished strokes
        strokes.forEach((stroke: Stroke, index: number) => {
            drawStroke(stroke.points, index === 0, false, stroke.width);
        });

        // Draw current stroke
        if (isDrawing && currentStroke.length > 0) {
            const width = isOutline ? 3 : detailStrokeWidth;
            const preview = strokeTool === 'free'
                ? currentStroke
                : nodeMode && hoverNode
                    ? pathThroughNodes([...currentStroke, hoverNode], [...curvedSegs, drawTool === 'curve'], false)
                    : pathThroughNodes(currentStroke, curvedSegs, false);
            drawStroke(preview, isOutline, true, width);
        }

        // Where the next node will land
        if (nodeMode && hoverNode) {
            ctx.beginPath();
            ctx.arc(hoverNode.x, hoverNode.y, 6, 0, Math.PI * 2);
            ctx.strokeStyle = token('--juniper-500');
            ctx.lineWidth = 2;
            ctx.stroke();
        }

        // Add labels
        ctx.fillStyle = token('--dough-500');
        ctx.font = `13px ${token('--font-body')}`;
        ctx.textAlign = 'right';
        ctx.fillText(t('canvas.size'), CANVAS_SIZE - 6, 16);
        ctx.textAlign = 'left';
        ctx.fillText(t('canvas.size'), 6, CANVAS_SIZE - 8);
    }, [strokes, isDrawing, currentStroke, color, detailStrokeWidth, t, backgroundImage, loadedBgImage, nodeMode, drawTool, hoverNode, isOutline, strokeTool, curvedSegs]);

    const getPoint = (clientX: number, clientY: number): Point2D => {
        const canvas = canvasRef.current!;
        const rect = canvas.getBoundingClientRect();
        const scaleX = CANVAS_SIZE / rect.width;
        const scaleY = CANVAS_SIZE / rect.height;
        return {
            x: Math.max(0, Math.min(CANVAS_SIZE, (clientX - rect.left) * scaleX)),
            y: Math.max(0, Math.min(CANVAS_SIZE, (clientY - rect.top) * scaleY))
        };
    };

    // Removes the detail stroke nearest to pt. The outline (index 0) is never erased:
    // otherwise the first detail would silently become the new outline.
    const eraseAt = (pt: Point2D) => {
        let hit = -1;
        let best = Infinity;
        strokes.forEach((stroke, index) => {
            if (index === 0) return;
            const reach = ERASE_HIT_PX + stroke.width * 2.5; // half the drawn width (1mm = 5px)
            for (let i = 1; i < stroke.points.length; i++) {
                const d = distanceToSegment(pt, stroke.points[i - 1], stroke.points[i]);
                if (d < reach && d < best) {
                    best = d;
                    hit = index;
                }
            }
        });
        if (hit !== -1) onStrokesChange(strokes.filter((_, i) => i !== hit));
    };

    const startStroke = (point: Point2D) => {
        setIsDrawing(true);
        setCurrentStroke([point]);
        setStrokeTool(drawTool);
        setCurvedSegs([]);
    };

    const commitStroke = (points: Point2D[], closed: boolean) => {
        setIsDrawing(false);
        setCurrentStroke([]);
        // The outline is always closed back to its start.
        const close = isOutline || closed;
        if (points.length < (close ? 3 : 2)) return;

        const finalPoints = strokeTool === 'free'
            ? smoothStroke(close ? [...points, { ...points[0] }] : points, isOutline)
            // the closing segment takes the current tool, like any other new segment
            : pathThroughNodes(points, close ? [...curvedSegs, drawTool === 'curve'] : curvedSegs, close);

        onStrokesChange([...strokes, { points: finalPoints, width: isOutline ? strokeWidth : detailStrokeWidth }]);
    };

    // Node tools: each tap places a snapped node; tapping the first node closes the shape,
    // tapping the last one again finishes it.
    const placeNode = (node: Point2D) => {
        const last = currentStroke[currentStroke.length - 1];
        if (currentStroke.length === 0) {
            startStroke(node);
        } else if (samePoint(node, last)) {
            commitStroke(currentStroke, false);
        } else if (currentStroke.length >= 3 && samePoint(node, currentStroke[0])) {
            commitStroke(currentStroke, true);
        } else {
            setCurrentStroke([...currentStroke, node]);
            setCurvedSegs([...curvedSegs, drawTool === 'curve']);
        }
    };

    const pendingNodes = isDrawing && strokeTool !== 'free';
    useEffect(() => onPendingNodesChange(pendingNodes), [pendingNodes, onPendingNodesChange]);

    useImperativeHandle(ref, () => ({
        undoNode: () => {
            if (!pendingNodes) return false;
            if (currentStroke.length <= 1) {
                setIsDrawing(false);
                setCurrentStroke([]);
            } else {
                setCurrentStroke(currentStroke.slice(0, -1));
                setCurvedSegs(curvedSegs.slice(0, -1));
            }
            return true;
        },
    }));

    const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
        const pt = getPoint(e.clientX, e.clientY);
        if (isEraseMode) {
            eraseAt(pt);
            return;
        }
        if (isMoveMode && backgroundImage) {
            setDragStart(pt);
            return;
        }
        if (nodeMode) {
            placeNode(snap(pt));
            return;
        }
        // Switched to freehand with nodes still pending: finish them first.
        if (isDrawing && strokeTool !== 'free') commitStroke(currentStroke, false);
        startStroke(pt);
    };

    const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
        const pt = getPoint(e.clientX, e.clientY);
        if (isMoveMode && dragStart) {
            onBackgroundMove(pt.x - dragStart.x, pt.y - dragStart.y);
            setDragStart(pt);
            return;
        }
        if (nodeMode) {
            const node = snap(pt);
            if (!hoverNode || !samePoint(node, hoverNode)) setHoverNode(node);
            return;
        }
        if (!isDrawing || strokeTool !== 'free') return;

        const lastPoint = currentStroke[currentStroke.length - 1];
        if (Math.hypot(pt.x - lastPoint.x, pt.y - lastPoint.y) > 5) {
            setCurrentStroke(prev => [...prev, pt]);
        }
    };

    const handlePointerUp = () => {
        if (isMoveMode) {
            setDragStart(null);
            return;
        }
        if (isDrawing && strokeTool === 'free') commitStroke(currentStroke, false);
    };

    const handlePointerLeave = () => {
        setHoverNode(null);
        handlePointerUp();
    };

    const handlePointerCancel = () => {
        setDragStart(null);
        setHoverNode(null);
        setIsDrawing(false);
        setCurrentStroke([]);
    };

    return (
        <div className="board">
            <canvas
                ref={canvasRef}
                width={CANVAS_SIZE}
                height={CANVAS_SIZE}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerLeave={handlePointerLeave}
                onPointerCancel={handlePointerCancel}
                className={isEraseMode ? 'is-erasing' : isMoveMode ? 'is-moving' : undefined}
            />
            <div className={`board-badge ${isMoveMode || isEraseMode ? 'is-moving' : ''}`} aria-live="polite">
                {isEraseMode
                    ? t('canvas.eraseMode')
                    : isMoveMode
                    ? t('canvas.movePhotoMode')
                    : strokes.length === 0
                        ? t('canvas.outlineMode')
                        : t('canvas.detailMode')}
                {nodeMode && !isEraseMode && !isMoveMode && ` · ${t('canvas.nodeHint')}`}
            </div>
        </div>
    );
};
