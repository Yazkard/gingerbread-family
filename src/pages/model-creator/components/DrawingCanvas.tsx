import React, { useRef, useEffect, useState } from 'react';
import { useTranslation } from '../../../i18n';
import type { Point2D, Stroke, BackgroundImage } from '../types';
import { distanceToSegment, smoothStroke } from '../utils/extrusionUtils';
import './Board.css';

const ERASE_HIT_PX = 12;

interface DrawingCanvasProps {
    strokes: Stroke[];
    onStrokesChange: (strokes: Stroke[]) => void;
    color: string;
    strokeWidth: number;
    detailStrokeWidth: number;
    backgroundImage: BackgroundImage | null;
    isMoveMode: boolean;
    isEraseMode: boolean;
    onBackgroundMove: (dx: number, dy: number) => void;
}

export const DrawingCanvas: React.FC<DrawingCanvasProps> = ({
    strokes,
    onStrokesChange,
    color,
    strokeWidth,
    detailStrokeWidth,
    backgroundImage,
    isMoveMode,
    isEraseMode,
    onBackgroundMove,
}) => {
    const { t } = useTranslation();
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [isDrawing, setIsDrawing] = useState(false);
    const [currentStroke, setCurrentStroke] = useState<Point2D[]>([]);
    const [dragStart, setDragStart] = useState<Point2D | null>(null);
    const [rawLoadedBgImage, setRawLoadedBgImage] = useState<HTMLImageElement | null>(null);
    const CANVAS_SIZE = 500;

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

            if (isOuter && isCurrent) {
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
            drawStroke(currentStroke, strokes.length === 0, true, strokes.length === 0 ? 3 : detailStrokeWidth);
        }

        // Add labels
        ctx.fillStyle = token('--dough-500');
        ctx.font = `13px ${token('--font-body')}`;
        ctx.textAlign = 'right';
        ctx.fillText(t('canvas.size'), CANVAS_SIZE - 6, 16);
        ctx.textAlign = 'left';
        ctx.fillText(t('canvas.size'), 6, CANVAS_SIZE - 8);
    }, [strokes, isDrawing, currentStroke, color, detailStrokeWidth, t, backgroundImage, loadedBgImage]);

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

    const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
        if (isEraseMode) {
            eraseAt(getPoint(e.clientX, e.clientY));
            return;
        }
        if (isMoveMode && backgroundImage) {
            setDragStart(getPoint(e.clientX, e.clientY));
            return;
        }
        setIsDrawing(true);
        setCurrentStroke([getPoint(e.clientX, e.clientY)]);
    };

    const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
        if (isMoveMode && dragStart) {
            const pt = getPoint(e.clientX, e.clientY);
            onBackgroundMove(pt.x - dragStart.x, pt.y - dragStart.y);
            setDragStart(pt);
            return;
        }
        if (!isDrawing) return;

        const newPoint = getPoint(e.clientX, e.clientY);
        const lastPoint = currentStroke[currentStroke.length - 1];

        const dist = Math.sqrt(
            Math.pow(newPoint.x - lastPoint.x, 2) +
            Math.pow(newPoint.y - lastPoint.y, 2)
        );

        if (dist > 5) {
            setCurrentStroke(prev => [...prev, newPoint]);
        }
    };

    const handleTouchStart = (e: React.TouchEvent<HTMLCanvasElement>) => {
        const touch = e.touches[0];
        if (isEraseMode) {
            eraseAt(getPoint(touch.clientX, touch.clientY));
            return;
        }
        if (isMoveMode && backgroundImage) {
            setDragStart(getPoint(touch.clientX, touch.clientY));
            return;
        }
        setIsDrawing(true);
        setCurrentStroke([getPoint(touch.clientX, touch.clientY)]);
    };

    const handleTouchMove = (e: React.TouchEvent<HTMLCanvasElement>) => {
        const touch = e.touches[0];
        if (isMoveMode && dragStart) {
            const pt = getPoint(touch.clientX, touch.clientY);
            onBackgroundMove(pt.x - dragStart.x, pt.y - dragStart.y);
            setDragStart(pt);
            return;
        }
        if (!isDrawing) return;
        const newPoint = getPoint(touch.clientX, touch.clientY);
        const lastPoint = currentStroke[currentStroke.length - 1];
        const dist = Math.sqrt(
            Math.pow(newPoint.x - lastPoint.x, 2) +
            Math.pow(newPoint.y - lastPoint.y, 2)
        );
        if (dist > 5) {
            setCurrentStroke(prev => [...prev, newPoint]);
        }
    };

    const handleTouchEnd = () => {
        if (isMoveMode) {
            setDragStart(null);
            return;
        }
        handleMouseUp();
    };

    const handleMouseUp = () => {
        if (isMoveMode) {
            setDragStart(null);
            return;
        }
        if (!isDrawing) return;
        setIsDrawing(false);

        if (currentStroke.length < 2) {
            setCurrentStroke([]);
            return;
        }

        const isOutline = strokes.length === 0;
        const finalPoints = [...currentStroke];
        // The outline is always closed back to its start.
        if (isOutline) finalPoints.push({ ...finalPoints[0] });

        const newStroke: Stroke = {
            points: smoothStroke(finalPoints, isOutline),
            width: strokes.length === 0 ? strokeWidth : detailStrokeWidth
        };

        onStrokesChange([...strokes, newStroke]);
        setCurrentStroke([]);
    };

    const handleTouchCancel = () => {
        setDragStart(null);
        setIsDrawing(false);
        setCurrentStroke([]);
    };

    const handleMouseLeave = () => {
        if (isMoveMode) {
            setDragStart(null);
            return;
        }
        if (isDrawing) {
            handleMouseUp();
        }
    };

    return (
        <div className="board">
            <canvas
                ref={canvasRef}
                width={CANVAS_SIZE}
                height={CANVAS_SIZE}
                onMouseDown={handleMouseDown}
                onMouseMove={handleMouseMove}
                onMouseUp={handleMouseUp}
                onMouseLeave={handleMouseLeave}
                onTouchStart={handleTouchStart}
                onTouchMove={handleTouchMove}
                onTouchEnd={handleTouchEnd}
                onTouchCancel={handleTouchCancel}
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
            </div>
        </div>
    );
};
