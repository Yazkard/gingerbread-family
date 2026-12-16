export interface Point2D {
    x: number;
    y: number;
}

export interface Stroke {
    points: Point2D[];
    width: number;
}

export interface DrawingState {
    strokes: Stroke[];
    isClosed: boolean;
    color: string;
    extrusionDepth: number;
}

export interface ExportOptions {
    filename: string;
    scale?: number;
}

export interface BackgroundImage {
    dataUrl: string;
    x: number;
    y: number;
    scale: number;
    opacity: number;
}

/** free: freehand; line/curve: click grid nodes joined by straight segments or a smooth curve */
export type DrawTool = 'free' | 'line' | 'curve';
