import React, { useRef, useState, useEffect } from 'react';
import {
  Upload, Sparkles, Play, RotateCcw, Trash2, Crosshair, CheckSquare,
  Layers, CornerDownLeft, Wand2, Grid, Square, Copy, ArrowRight, ArrowDown,
  SplitSquareVertical, Check, X, Plus, Minus
} from 'lucide-react';
import { ParkingSlot, UploadResponse } from '../types';

interface CalibrateCanvasProps {
  uploadData: UploadResponse | null;
  lotCorners: [number, number][];
  setLotCorners: React.Dispatch<React.SetStateAction<[number, number][]>>;
  slots: ParkingSlot[];
  setSlots: React.Dispatch<React.SetStateAction<ParkingSlot[]>>;
  onUploadFile: (file: File) => Promise<void>;
  onLoadPreset: () => Promise<void>;
  onAutoDetect: () => Promise<void>;
  onGenerateGrid: (rows?: number, cols?: number) => Promise<void>;
  onStartDetection: () => void;
  isLoading: boolean;
}

type DrawTool = 'box' | 'row' | 'polygon' | 'boundary';

interface PendingRow {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  bays: number;
}

export const CalibrateCanvas: React.FC<CalibrateCanvasProps> = ({
  uploadData,
  lotCorners,
  setLotCorners,
  slots,
  setSlots,
  onUploadFile,
  onLoadPreset,
  onAutoDetect,
  onGenerateGrid,
  onStartDetection,
  isLoading,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [drawTool, setDrawTool] = useState<DrawTool>('box');
  const [currentSlotPoints, setCurrentSlotPoints] = useState<[number, number][]>([]);
  const [dragBoxStart, setDragBoxStart] = useState<[number, number] | null>(null);
  const [dragBoxCurrent, setDragBoxCurrent] = useState<[number, number] | null>(null);
  const [pendingRow, setPendingRow] = useState<PendingRow | null>(null);

  const [selectedSlotIndex, setSelectedSlotIndex] = useState<number | null>(null);
  const [hoveredVertex, setHoveredVertex] = useState<{ type: 'corner' | 'slot'; index: number; ptIndex: number } | null>(null);
  const [draggingVertex, setDraggingVertex] = useState<{ type: 'corner' | 'slot'; index: number; ptIndex: number } | null>(null);
  const [draggingSlot, setDraggingSlot] = useState<{ index: number; startMouse: [number, number]; initialPoints: [number, number][] } | null>(null);

  const [slotPrefix, setSlotPrefix] = useState('A');
  const [isDragOver, setIsDragOver] = useState(false);
  const imageObjRef = useRef<HTMLImageElement | null>(null);

  // Load image when first_frame is present
  useEffect(() => {
    if (!uploadData?.first_frame) {
      imageObjRef.current = null;
      return;
    }
    const img = new Image();
    img.src = uploadData.first_frame;
    img.onload = () => {
      imageObjRef.current = img;
      renderCanvas();
    };
  }, [uploadData?.first_frame]);

  // Re-render canvas whenever geometry or drawing state changes
  useEffect(() => {
    renderCanvas();
  }, [lotCorners, slots, currentSlotPoints, dragBoxStart, dragBoxCurrent, pendingRow, drawTool, hoveredVertex, draggingVertex, draggingSlot, selectedSlotIndex]);

  // Keyboard shortcuts: D to duplicate, Delete to remove, Esc to cancel
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

      if ((e.key === 'd' || e.key === 'D') && (selectedSlotIndex !== null || slots.length > 0)) {
        e.preventDefault();
        duplicateSlotRight(selectedSlotIndex ?? slots.length - 1);
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedSlotIndex !== null) {
        e.preventDefault();
        removeSlot(selectedSlotIndex);
      } else if (e.key === 'Escape') {
        setCurrentSlotPoints([]);
        setDragBoxStart(null);
        setDragBoxCurrent(null);
        setPendingRow(null);
        setSelectedSlotIndex(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedSlotIndex, slots, slotPrefix]);

  // Helper: check if a point is inside a polygon (ray casting)
  const isPointInPolygon = (pt: [number, number], poly: [number, number][]) => {
    const [x, y] = pt;
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i][0], yi = poly[i][1];
      const xj = poly[j][0], yj = poly[j][1];
      const intersect = ((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  };

  const getAdjacentOffset = (
    points: [number, number][],
    direction: 'right' | 'down',
  ): [number, number] => {
    if (points.length !== 4) {
      const xs = points.map((point) => point[0]);
      const ys = points.map((point) => point[1]);
      return direction === 'right'
        ? [Math.max(...xs) - Math.min(...xs) + 1, 0]
        : [0, Math.max(...ys) - Math.min(...ys) + 1];
    }

    const edges = points.map((point, index) => {
      const next = points[(index + 1) % points.length];
      return [next[0] - point[0], next[1] - point[1]] as [number, number];
    });
    const candidates: [number, number][] = [
      [(edges[0][0] - edges[2][0]) / 2, (edges[0][1] - edges[2][1]) / 2],
      [(edges[1][0] - edges[3][0]) / 2, (edges[1][1] - edges[3][1]) / 2],
    ];
    const score = ([x, y]: [number, number]) => (
      direction === 'right'
        ? Math.abs(x) / (Math.abs(y) + 1)
        : Math.abs(y) / (Math.abs(x) + 1)
    );
    let [dx, dy] = candidates.reduce((best, candidate) => (
      score(candidate) > score(best) ? candidate : best
    ));

    if ((direction === 'right' && dx < 0) || (direction === 'down' && dy < 0)) {
      dx = -dx;
      dy = -dy;
    }

    return direction === 'right'
      ? [Math.round(dx) + 1, Math.round(dy)]
      : [Math.round(dx), Math.round(dy) + 1];
  };

  // Duplicate a slot directly to the right
  const duplicateSlotRight = (idx: number) => {
    if (idx < 0 || idx >= slots.length) return;
    const target = slots[idx];
    const [offsetX, offsetY] = getAdjacentOffset(target.points, 'right');

    const newPoints = target.points.map(([x, y]) => [
      Math.round(x + offsetX),
      Math.round(y + offsetY),
    ] as [number, number]);
    const nextNum = slots.length + 1;
    const newSlot: ParkingSlot = {
      id: `slot_${Date.now()}_${nextNum}`,
      name: `Bay ${slotPrefix}${nextNum}`,
      points: newPoints,
    };
    setSlots((prev) => [...prev, newSlot]);
    setSelectedSlotIndex(slots.length);
  };

  // Duplicate a slot downwards (next row)
  const duplicateSlotDown = (idx: number) => {
    if (idx < 0 || idx >= slots.length) return;
    const target = slots[idx];
    const [offsetX, offsetY] = getAdjacentOffset(target.points, 'down');

    const newPoints = target.points.map(([x, y]) => [
      Math.round(x + offsetX),
      Math.round(y + offsetY),
    ] as [number, number]);
    const nextNum = slots.length + 1;
    const newSlot: ParkingSlot = {
      id: `slot_${Date.now()}_${nextNum}`,
      name: `Bay ${slotPrefix}${nextNum}`,
      points: newPoints,
    };
    setSlots((prev) => [...prev, newSlot]);
    setSelectedSlotIndex(slots.length);
  };

  // Confirm pending row subdivision into multiple bays
  const applyPendingRow = () => {
    if (!pendingRow) return;
    const { x1, y1, x2, y2, bays } = pendingRow;
    const bw = x2 - x1;
    const bayW = bw / bays;

    const newSlots: ParkingSlot[] = [];
    const startIndex = slots.length + 1;

    for (let i = 0; i < bays; i++) {
      const sx1 = Math.round(x1 + i * bayW);
      const sx2 = Math.round(x1 + (i + 1) * bayW);
      newSlots.push({
        id: `slot_${Date.now()}_${startIndex + i}`,
        name: `Bay ${slotPrefix}${startIndex + i}`,
        points: [
          [sx1, y1],
          [sx2, y1],
          [sx2, y2],
          [sx1, y2],
        ],
      });
    }

    setSlots((prev) => [...prev, ...newSlots]);
    setPendingRow(null);
    setSelectedSlotIndex(slots.length);
  };

  // Render on HTML5 Canvas
  const renderCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas || !imageObjRef.current) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const img = imageObjRef.current;
    if (canvas.width !== img.width || canvas.height !== img.height) {
      canvas.width = img.width;
      canvas.height = img.height;
    }

    // 1. Draw base video frame
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    // 2. Draw Outer Lot Boundary (4 Corners)
    if (lotCorners.length > 0) {
      ctx.beginPath();
      lotCorners.forEach((pt, i) => {
        if (i === 0) ctx.moveTo(pt[0], pt[1]);
        else ctx.lineTo(pt[0], pt[1]);
      });
      if (lotCorners.length === 4) {
        ctx.closePath();
        ctx.fillStyle = 'rgba(56, 189, 248, 0.12)';
        ctx.fill();
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 3;
        ctx.setLineDash([8, 6]);
        ctx.stroke();
        ctx.setLineDash([]);
      } else {
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 3;
        ctx.stroke();
      }

      lotCorners.forEach((pt, i) => {
        ctx.beginPath();
        ctx.arc(pt[0], pt[1], 7, 0, Math.PI * 2);
        ctx.fillStyle = '#0284c7';
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2.5;
        ctx.stroke();

        ctx.font = 'bold 13px sans-serif';
        ctx.fillStyle = '#38bdf8';
        ctx.fillText(`C${i + 1}`, pt[0] + 12, pt[1] - 8);
      });
    }

    // 3. Draw Completed Parking Slots
    slots.forEach((slot, idx) => {
      const isSelected = selectedSlotIndex === idx;
      const isOccupied = slot.status === 'occupied';
      const fillColor = isOccupied ? 'rgba(244, 63, 94, 0.30)' : 'rgba(16, 185, 129, 0.22)';
      const borderColor = isOccupied ? '#f43f5e' : '#34d399';
      const pts = slot.points;
      if (pts.length < 3) return;

      ctx.beginPath();
      pts.forEach((pt, i) => {
        if (i === 0) ctx.moveTo(pt[0], pt[1]);
        else ctx.lineTo(pt[0], pt[1]);
      });
      ctx.closePath();

      ctx.fillStyle = isSelected ? (isOccupied ? 'rgba(244, 63, 94, 0.42)' : 'rgba(16, 185, 129, 0.35)') : fillColor;
      ctx.fill();
      ctx.strokeStyle = isSelected ? (isOccupied ? '#fb7185' : '#10b981') : borderColor;
      ctx.lineWidth = isSelected ? 3 : 1.8;
      ctx.stroke();

      // Corner handles
      pts.forEach((pt) => {
        ctx.beginPath();
        ctx.arc(pt[0], pt[1], isSelected ? 6 : 4, 0, Math.PI * 2);
        ctx.fillStyle = isOccupied ? '#f43f5e' : (isSelected ? '#10b981' : '#059669');
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      });

      // Slot center label pill
      const cx = pts.reduce((acc, p) => acc + p[0], 0) / pts.length;
      const cy = pts.reduce((acc, p) => acc + p[1], 0) / pts.length;

      ctx.font = 'bold 11px sans-serif';
      const statusText = slot.status ? ` · ${slot.status.toUpperCase()}` : '';
      const text = `${slot.name || `P${idx + 1}`}${statusText}`;
      const textWidth = ctx.measureText(text).width;

      ctx.fillStyle = isSelected
        ? (isOccupied ? 'rgba(136, 19, 55, 0.95)' : 'rgba(6, 78, 59, 0.95)')
        : 'rgba(15, 23, 42, 0.88)';
      ctx.fillRect(cx - textWidth / 2 - 4, cy - 9, textWidth + 8, 18);
      ctx.strokeStyle = isSelected ? (isOccupied ? '#fb7185' : '#34d399') : borderColor;
      ctx.lineWidth = 1;
      ctx.strokeRect(cx - textWidth / 2 - 4, cy - 9, textWidth + 8, 18);

      ctx.fillStyle = isOccupied ? '#fecdd3' : '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, cx, cy);
      ctx.textAlign = 'start';
      ctx.textBaseline = 'alphabetic';
    });

    // 4. Live Drag Bounding Box Preview (Box Tool)
    if (dragBoxStart && dragBoxCurrent && drawTool === 'box') {
      const x1 = Math.min(dragBoxStart[0], dragBoxCurrent[0]);
      const y1 = Math.min(dragBoxStart[1], dragBoxCurrent[1]);
      const x2 = Math.max(dragBoxStart[0], dragBoxCurrent[0]);
      const y2 = Math.max(dragBoxStart[1], dragBoxCurrent[1]);
      const bw = x2 - x1;
      const bh = y2 - y1;

      ctx.fillStyle = 'rgba(16, 185, 129, 0.28)';
      ctx.fillRect(x1, y1, bw, bh);

      ctx.strokeStyle = '#10b981';
      ctx.lineWidth = 2.5;
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(x1, y1, bw, bh);
      ctx.setLineDash([]);

      const previewText = `Bay ${slotPrefix}${slots.length + 1} (${bw}×${bh}px)`;
      ctx.font = 'bold 12px sans-serif';
      const pw = ctx.measureText(previewText).width;
      const pcx = x1 + bw / 2;
      const pcy = y1 + bh / 2;

      ctx.fillStyle = 'rgba(15, 23, 42, 0.90)';
      ctx.fillRect(pcx - pw / 2 - 6, pcy - 11, pw + 12, 22);
      ctx.strokeStyle = '#34d399';
      ctx.lineWidth = 1;
      ctx.strokeRect(pcx - pw / 2 - 6, pcy - 11, pw + 12, 22);

      ctx.fillStyle = '#34d399';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(previewText, pcx, pcy);
      ctx.textAlign = 'start';
      ctx.textBaseline = 'alphabetic';
    }

    // 5. Live Row Lane Drag Preview & Subdivision (Row Tool)
    const activeRow = pendingRow || (dragBoxStart && dragBoxCurrent && drawTool === 'row' ? {
      x1: Math.min(dragBoxStart[0], dragBoxCurrent[0]),
      y1: Math.min(dragBoxStart[1], dragBoxCurrent[1]),
      x2: Math.max(dragBoxStart[0], dragBoxCurrent[0]),
      y2: Math.max(dragBoxStart[1], dragBoxCurrent[1]),
      bays: Math.max(2, Math.round(Math.abs(dragBoxCurrent[0] - dragBoxStart[0]) / 32)),
    } : null);

    if (activeRow) {
      const { x1, y1, x2, y2, bays } = activeRow;
      const rw = x2 - x1;
      const rh = y2 - y1;
      const bayW = rw / bays;

      // Outer row outline
      ctx.fillStyle = 'rgba(14, 165, 233, 0.15)';
      ctx.fillRect(x1, y1, rw, rh);
      ctx.strokeStyle = '#0284c7';
      ctx.lineWidth = 2.5;
      ctx.strokeRect(x1, y1, rw, rh);

      // Subdivided bay lines
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      for (let i = 1; i < bays; i++) {
        const bx = x1 + i * bayW;
        ctx.beginPath();
        ctx.moveTo(bx, y1);
        ctx.lineTo(bx, y2);
        ctx.stroke();
      }
      ctx.setLineDash([]);

      // Bay labels inside preview
      ctx.font = 'bold 10px sans-serif';
      ctx.fillStyle = '#38bdf8';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let i = 0; i < bays; i++) {
        const cx = x1 + (i + 0.5) * bayW;
        const cy = y1 + rh / 2;
        ctx.fillText(`${slotPrefix}${slots.length + 1 + i}`, cx, cy);
      }
      ctx.textAlign = 'start';
      ctx.textBaseline = 'alphabetic';
    }

    // 6. In-Progress Polygon Points (Polygon Tool)
    if (currentSlotPoints.length > 0) {
      ctx.beginPath();
      currentSlotPoints.forEach((pt, i) => {
        if (i === 0) ctx.moveTo(pt[0], pt[1]);
        else ctx.lineTo(pt[0], pt[1]);
      });
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 2.5;
      ctx.setLineDash([6, 4]);
      ctx.stroke();
      ctx.setLineDash([]);

      currentSlotPoints.forEach((pt, i) => {
        ctx.beginPath();
        ctx.arc(pt[0], pt[1], 6, 0, Math.PI * 2);
        ctx.fillStyle = '#f59e0b';
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.stroke();

        ctx.font = '12px sans-serif';
        ctx.fillStyle = '#fbbf24';
        ctx.fillText(`Pt ${i + 1}/4`, pt[0] + 10, pt[1] - 6);
      });
    }
  };

  // Canvas Mouse Coordinates Helper
  const getCanvasCoords = (e: React.MouseEvent<HTMLCanvasElement>): [number, number] => {
    const canvas = canvasRef.current;
    if (!canvas) return [0, 0];
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    const x = (e.clientX - rect.left) * scaleX;
    const y = (e.clientY - rect.top) * scaleY;
    return [Math.round(x), Math.round(y)];
  };

  // Find near vertex within click radius
  const findNearVertex = (coords: [number, number], radius = 14) => {
    const [x, y] = coords;
    for (let i = 0; i < lotCorners.length; i++) {
      const dist = Math.hypot(lotCorners[i][0] - x, lotCorners[i][1] - y);
      if (dist <= radius) return { type: 'corner' as const, index: 0, ptIndex: i };
    }
    for (let sIdx = 0; sIdx < slots.length; sIdx++) {
      for (let pIdx = 0; pIdx < slots[sIdx].points.length; pIdx++) {
        const pt = slots[sIdx].points[pIdx];
        const dist = Math.hypot(pt[0] - x, pt[1] - y);
        if (dist <= radius) return { type: 'slot' as const, index: sIdx, ptIndex: pIdx };
      }
    }
    return null;
  };

  // Find slot clicked inside
  const findSlotAtPoint = (coords: [number, number]): number | null => {
    for (let i = slots.length - 1; i >= 0; i--) {
      if (isPointInPolygon(coords, slots[i].points)) {
        return i;
      }
    }
    return null;
  };

  // Mouse Down
  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!uploadData) return;
    const coords = getCanvasCoords(e);
    const near = findNearVertex(coords);

    // 1. Dragging a corner / vertex
    if (near) {
      setDraggingVertex(near);
      if (near.type === 'slot') setSelectedSlotIndex(near.index);
      return;
    }

    // 2. Clicked inside an existing slot -> select and start drag-moving it
    const clickedSlotIdx = findSlotAtPoint(coords);
    if (clickedSlotIdx !== null && drawTool !== 'boundary' && currentSlotPoints.length === 0 && !pendingRow) {
      setSelectedSlotIndex(clickedSlotIdx);
      setDraggingSlot({
        index: clickedSlotIdx,
        startMouse: coords,
        initialPoints: slots[clickedSlotIdx].points.map((p) => [...p] as [number, number]),
      });
      return;
    }

    // Deselect if clicked empty space
    setSelectedSlotIndex(null);

    // 3. Drawing based on tool
    if (drawTool === 'boundary') {
      if (lotCorners.length < 4) {
        setLotCorners((prev) => [...prev, coords]);
      }
    } else if (drawTool === 'box' || drawTool === 'row') {
      setDragBoxStart(coords);
      setDragBoxCurrent(coords);
    } else if (drawTool === 'polygon') {
      const nextPoints = [...currentSlotPoints, coords];
      if (nextPoints.length === 4) {
        const nextId = `slot_${Date.now()}_${slots.length + 1}`;
        const nextName = `Bay ${slotPrefix}${slots.length + 1}`;
        setSlots((prev) => [...prev, { id: nextId, name: nextName, points: nextPoints }]);
        setCurrentSlotPoints([]);
        setSelectedSlotIndex(slots.length);
      } else {
        setCurrentSlotPoints(nextPoints);
      }
    }
  };

  // Mouse Move
  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const coords = getCanvasCoords(e);

    // Dragging vertex
    if (draggingVertex) {
      if (draggingVertex.type === 'corner') {
        setLotCorners((prev) => {
          const updated = [...prev];
          updated[draggingVertex.ptIndex] = coords;
          return updated;
        });
      } else if (draggingVertex.type === 'slot') {
        setSlots((prev) => {
          const updated = [...prev];
          const slot = { ...updated[draggingVertex.index] };
          const pts = [...slot.points];
          pts[draggingVertex.ptIndex] = coords;
          slot.points = pts;
          updated[draggingVertex.index] = slot;
          return updated;
        });
      }
      return;
    }

    // Dragging entire slot
    if (draggingSlot) {
      const dx = coords[0] - draggingSlot.startMouse[0];
      const dy = coords[1] - draggingSlot.startMouse[1];
      setSlots((prev) => {
        const updated = [...prev];
        const slot = { ...updated[draggingSlot.index] };
        slot.points = draggingSlot.initialPoints.map(([x, y]) => [Math.round(x + dx), Math.round(y + dy)] as [number, number]);
        updated[draggingSlot.index] = slot;
        return updated;
      });
      return;
    }

    // Dragging bounding box or row
    if (dragBoxStart) {
      setDragBoxCurrent(coords);
      return;
    }

    const near = findNearVertex(coords);
    setHoveredVertex(near);
  };

  // Mouse Up
  const handleMouseUp = () => {
    if (dragBoxStart && dragBoxCurrent) {
      const x1 = Math.min(dragBoxStart[0], dragBoxCurrent[0]);
      const y1 = Math.min(dragBoxStart[1], dragBoxCurrent[1]);
      const x2 = Math.max(dragBoxStart[0], dragBoxCurrent[0]);
      const y2 = Math.max(dragBoxStart[1], dragBoxCurrent[1]);
      const w = x2 - x1;
      const h = y2 - y1;

      if (w >= 14 && h >= 14) {
        if (drawTool === 'box') {
          // Single box
          const newPoints: [number, number][] = [
            [x1, y1],
            [x2, y1],
            [x2, y2],
            [x1, y2],
          ];
          const nextId = `slot_${Date.now()}_${slots.length + 1}`;
          const nextName = `Bay ${slotPrefix}${slots.length + 1}`;
          setSlots((prev) => [...prev, { id: nextId, name: nextName, points: newPoints }]);
          setSelectedSlotIndex(slots.length);
        } else if (drawTool === 'row') {
          // Open pending row toolbar to allow tweaking bay count
          const estimatedBays = Math.max(2, Math.round(w / 32));
          setPendingRow({ x1, y1, x2, y2, bays: estimatedBays });
        }
      }
      setDragBoxStart(null);
      setDragBoxCurrent(null);
    }

    setDraggingVertex(null);
    setDraggingSlot(null);
  };

  // Drag and drop video file
  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      onUploadFile(e.dataTransfer.files[0]);
    }
  };

  const undoLastPoint = () => {
    if (currentSlotPoints.length > 0) {
      setCurrentSlotPoints((prev) => prev.slice(0, -1));
    } else if (drawTool === 'boundary' && lotCorners.length > 0) {
      setLotCorners((prev) => prev.slice(0, -1));
    } else if (slots.length > 0) {
      setSlots((prev) => prev.slice(0, -1));
    }
  };

  const removeSlot = (idx: number) => {
    setSlots((prev) => prev.filter((_, i) => i !== idx));
    if (selectedSlotIndex === idx) setSelectedSlotIndex(null);
  };

  return (
    <div className="space-y-6">
      {/* Upload Zone */}
      {!uploadData ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragOver(true);
          }}
          onDragLeave={() => setIsDragOver(false)}
          onDrop={handleDrop}
          className={`border-2 border-dashed rounded-3xl p-12 text-center transition-all ${
            isDragOver
              ? 'border-emerald-500 bg-emerald-500/10'
              : 'border-slate-800 bg-slate-900/60 hover:border-slate-700'
          }`}
        >
          <input
            type="file"
            ref={fileInputRef}
            onChange={(e) => e.target.files?.[0] && onUploadFile(e.target.files[0])}
            accept="video/mp4,video/avi,video/mov"
            className="hidden"
          />

          <div className="max-w-md mx-auto space-y-4">
            <div className="w-16 h-16 mx-auto rounded-2xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400">
              <Upload className="w-8 h-8" />
            </div>

            <div>
              <h3 className="text-lg font-semibold text-white">Upload Parking Surveillance Video</h3>
              <p className="text-sm text-slate-400 mt-1">
                Drag and drop your <span className="text-slate-300 font-mono">.mp4</span> parking video or browse files
              </p>
            </div>

            <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-3">
              <button
                onClick={() => fileInputRef.current?.click()}
                disabled={isLoading}
                className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-medium transition shadow-lg shadow-emerald-900/30 flex items-center justify-center gap-2"
              >
                <Upload className="w-4 h-4" />
                <span>Select MP4 Video</span>
              </button>

              <button
                onClick={onLoadPreset}
                disabled={isLoading}
                className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-emerald-300 border border-emerald-500/30 text-sm font-medium transition flex items-center justify-center gap-2"
              >
                <Sparkles className="w-4 h-4 text-emerald-400" />
                <span>Load Sample Preset</span>
              </button>
            </div>

            <p className="text-xs text-slate-500 pt-2">
              Tip: Upload surveillance footage, draw parking slot bounding boxes, and let AI track vehicles &amp; motion!
            </p>
          </div>
        </div>
      ) : (
        /* Video Loaded -> Calibration Canvas Workspace */
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
          {/* Main Canvas Area (3 cols) */}
          <div className="lg:col-span-3 space-y-3">
            {/* Top Toolbar */}
            <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-3 flex flex-wrap items-center justify-between gap-3">
              {/* Tool Switcher */}
              <div className="flex items-center flex-wrap gap-2">
                <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider pl-1">Tool:</span>
                
                {/* 1. Rectangle Bounding Box Tool (Primary) */}
                <button
                  onClick={() => {
                    setDrawTool('box');
                    setCurrentSlotPoints([]);
                    setPendingRow(null);
                  }}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition ${
                    drawTool === 'box'
                      ? 'bg-emerald-600 text-white shadow-md shadow-emerald-900/40 ring-2 ring-emerald-400/50'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                  title="Drag over a parking space to create 1 slot bounding box"
                >
                  <Square className="w-3.5 h-3.5" />
                  <span>Single Box</span>
                </button>

                {/* 2. Lane / Row Subdivider Tool (Super-Power for whole lanes) */}
                <button
                  onClick={() => {
                    setDrawTool('row');
                    setCurrentSlotPoints([]);
                    setPendingRow(null);
                  }}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition ${
                    drawTool === 'row'
                      ? 'bg-sky-600 text-white shadow-md shadow-sky-900/40 ring-2 ring-sky-400/50'
                      : 'bg-slate-800 text-cyan-300 hover:bg-slate-700 border border-cyan-500/30'
                  }`}
                  title="Drag over an entire row of cars, then subdivide into N bays instantly!"
                >
                  <SplitSquareVertical className="w-3.5 h-3.5" />
                  <span>Row Lane Tool</span>
                </button>

                {/* 3. Polygon Tool (4-Point) */}
                <button
                  onClick={() => {
                    setDrawTool('polygon');
                    setCurrentSlotPoints([]);
                    setPendingRow(null);
                  }}
                  className={`px-3 py-1.5 rounded-xl text-xs font-medium flex items-center gap-1.5 transition ${
                    drawTool === 'polygon'
                      ? 'bg-emerald-600 text-white shadow-md shadow-emerald-900/40'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                  title="Click 4 points to define slanted / angled parking bays"
                >
                  <Crosshair className="w-3.5 h-3.5" />
                  <span>Polygon (4-pt)</span>
                </button>

                {/* 4. Outer Boundary */}
                <button
                  onClick={() => {
                    setDrawTool('boundary');
                    setCurrentSlotPoints([]);
                    setPendingRow(null);
                  }}
                  className={`px-3 py-1.5 rounded-xl text-xs font-medium flex items-center gap-1.5 transition ${
                    drawTool === 'boundary'
                      ? 'bg-indigo-600 text-white shadow-md shadow-indigo-900/30 ring-2 ring-indigo-400/50'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                  title="Click 4 outer lot corners for homography 2D map calibration"
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>Boundary ({lotCorners.length}/4)</span>
                </button>

                {/* Bay Prefix Selector */}
                <div className="flex items-center gap-1 bg-slate-950 px-2 py-1 rounded-xl border border-slate-800 text-xs">
                  <span className="text-slate-400 text-[11px]">Row:</span>
                  <input
                    type="text"
                    maxLength={2}
                    value={slotPrefix}
                    onChange={(e) => setSlotPrefix(e.target.value.toUpperCase())}
                    className="w-7 text-center font-bold text-emerald-400 bg-transparent outline-none uppercase"
                    title="Change row letter prefix (A, B, C...)"
                  />
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex items-center flex-wrap gap-2">
                {/* 1-Click AI Auto-Detect */}
                <button
                  onClick={onAutoDetect}
                  disabled={isLoading}
                  title="Infer parking bays from detected vehicle rows; review the mapping before live detection"
                  className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white text-xs font-semibold shadow-md shadow-indigo-950/50 flex items-center gap-1.5 transition"
                >
                  <Wand2 className="w-3.5 h-3.5 text-yellow-300" />
                  <span>{isLoading ? 'Working...' : 'AI Auto-Detect'}</span>
                </button>

                {/* 1-Click Auto Grid */}
                <button
                  onClick={() => onGenerateGrid(2, 6)}
                  disabled={isLoading}
                  title="Generate a uniform 2x6 row grid layout"
                  className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-cyan-500/30 text-xs font-medium flex items-center gap-1.5 transition"
                >
                  <Grid className="w-3.5 h-3.5" />
                  <span>Auto-Grid</span>
                </button>

                <button
                  onClick={undoLastPoint}
                  disabled={slots.length === 0 && currentSlotPoints.length === 0 && lotCorners.length === 0}
                  title="Undo last slot or point"
                  className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 disabled:opacity-40 text-xs font-medium flex items-center gap-1 transition"
                >
                  <CornerDownLeft className="w-3.5 h-3.5" />
                  <span>Undo</span>
                </button>

                <button
                  onClick={onLoadPreset}
                  className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-emerald-300 border border-emerald-500/30 text-xs font-medium flex items-center gap-1.5 transition"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Preset</span>
                </button>

                <button
                  onClick={onStartDetection}
                  disabled={slots.length === 0}
                  className="px-4 py-1.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-500 hover:from-emerald-500 hover:to-teal-400 text-white text-xs font-semibold shadow-lg shadow-emerald-900/40 flex items-center gap-1.5 transition disabled:opacity-40"
                >
                  <Play className="w-3.5 h-3.5 fill-white" />
                  <span>Start Live Detection</span>
                </button>
              </div>
            </div>

            {/* Interactive Canvas Container */}
            <div className="relative bg-slate-950 border border-slate-800 rounded-2xl overflow-hidden shadow-2xl flex items-center justify-center">
              <canvas
                ref={canvasRef}
                onMouseDown={handleMouseDown}
                onMouseMove={handleMouseMove}
                onMouseUp={handleMouseUp}
                className="max-w-full max-h-[70vh] w-auto h-auto object-contain cursor-crosshair select-none block"
                style={{ maxHeight: '68vh' }}
              />

              {/* In-canvas Guidance Overlay Banner */}
              <div className="absolute bottom-3 left-3 bg-slate-900/90 backdrop-blur-md px-3.5 py-1.5 rounded-xl border border-slate-800 text-xs text-slate-300 flex items-center gap-2 shadow-lg">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
                {drawTool === 'boundary' ? (
                  <span>
                    Click 4 outer lot corners in order (TL, TR, BR, BL). Placed: <strong className="text-sky-400">{lotCorners.length}/4</strong>
                  </span>
                ) : drawTool === 'row' ? (
                  <span>
                    <strong>Drag across an entire row of cars</strong> to instantly subdivide into multiple parking bays!
                  </span>
                ) : drawTool === 'box' ? (
                  <span>
                    <strong>Drag on canvas</strong> to draw 1 parking slot box. Press <kbd className="px-1.5 py-0.5 bg-slate-800 rounded text-amber-300 font-mono">D</kbd> to duplicate right.
                  </span>
                ) : currentSlotPoints.length > 0 ? (
                  <span>
                    Click next corner for slot polygon: <strong className="text-amber-400">{currentSlotPoints.length + 1} of 4</strong>
                  </span>
                ) : (
                  <span>Click 4 points to define an angled parking bay.</span>
                )}
              </div>

              {/* Row Subdivider Confirmation Bar */}
              {pendingRow && (
                <div className="absolute top-3 left-1/2 -translate-x-1/2 bg-slate-900/95 backdrop-blur-md px-4 py-2.5 rounded-2xl border border-sky-500/50 text-xs text-white flex items-center gap-3 shadow-2xl z-20">
                  <span className="font-semibold text-sky-400 flex items-center gap-1.5">
                    <SplitSquareVertical className="w-4 h-4" />
                    Row Bays:
                  </span>
                  <div className="flex items-center gap-1 bg-slate-950 px-2 py-1 rounded-xl border border-slate-800">
                    <button
                      onClick={() => setPendingRow((r) => r ? { ...r, bays: Math.max(1, r.bays - 1) } : null)}
                      className="p-1 hover:text-sky-400 text-slate-400 transition"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <span className="w-9 text-center font-bold text-white">{pendingRow.bays}</span>
                    <button
                      onClick={() => setPendingRow((r) => r ? { ...r, bays: r.bays + 1 } : null)}
                      className="p-1 hover:text-sky-400 text-slate-400 transition"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <button
                    onClick={applyPendingRow}
                    className="px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-semibold flex items-center gap-1 shadow-md transition"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Create {pendingRow.bays} Bays</span>
                  </button>
                  <button
                    onClick={() => setPendingRow(null)}
                    className="p-1.5 rounded-xl hover:bg-slate-800 text-slate-400 hover:text-white transition"
                    title="Cancel"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {/* Floating Duplicate Toolbar for selected slot */}
              {selectedSlotIndex !== null && slots[selectedSlotIndex] && !pendingRow && (
                <div className="absolute top-3 left-3 bg-slate-900/95 backdrop-blur-md px-3 py-2 rounded-xl border border-emerald-500/40 text-xs text-white flex items-center gap-2 shadow-2xl">
                  <span className="font-semibold text-emerald-400">{slots[selectedSlotIndex].name}</span>
                  <div className="h-3 w-px bg-slate-700" />
                  <button
                    onClick={() => duplicateSlotRight(selectedSlotIndex)}
                    className="px-2 py-1 rounded bg-emerald-600/30 hover:bg-emerald-600 text-emerald-300 hover:text-white text-[11px] font-medium flex items-center gap-1 transition"
                    title="Duplicate bay to the right (Shortcut: D)"
                  >
                    <ArrowRight className="w-3 h-3" />
                    <span>Duplicate Right (D)</span>
                  </button>
                  <button
                    onClick={() => duplicateSlotDown(selectedSlotIndex)}
                    className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white text-[11px] font-medium flex items-center gap-1 transition"
                    title="Duplicate bay downwards (next row)"
                  >
                    <ArrowDown className="w-3 h-3" />
                    <span>Row Down</span>
                  </button>
                  <button
                    onClick={() => removeSlot(selectedSlotIndex)}
                    className="p-1 rounded text-rose-400 hover:bg-rose-500/20 transition"
                    title="Delete this slot (Shortcut: Del)"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Right Sidebar: Slots List & Settings (1 col) */}
          <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4 flex flex-col h-[75vh]">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div>
                <h4 className="text-sm font-semibold text-white">Configured Slots</h4>
                <p className="text-xs text-slate-400">{slots.length} bays mapped</p>
              </div>
              <button
                onClick={() => setSlots([])}
                disabled={slots.length === 0}
                className="text-xs text-rose-400 hover:text-rose-300 disabled:opacity-30 flex items-center gap-1 transition"
              >
                <Trash2 className="w-3 h-3" />
                Clear All
              </button>
            </div>

            {/* Boundary Status Pill */}
            <div className="my-3 p-3 rounded-xl bg-slate-950/70 border border-slate-800 text-xs">
              <div className="flex items-center justify-between text-slate-300">
                <span className="font-medium">Homography Boundary:</span>
                <span
                  className={`font-semibold ${
                    lotCorners.length === 4 ? 'text-emerald-400' : 'text-amber-400'
                  }`}
                >
                  {lotCorners.length === 4 ? 'Active (4/4)' : `${lotCorners.length}/4 corners`}
                </span>
              </div>
              {lotCorners.length === 4 && (
                <button
                  onClick={() => setLotCorners([])}
                  className="mt-2 text-[11px] text-slate-400 hover:text-rose-400 transition"
                >
                  Reset boundary corners
                </button>
              )}
            </div>

            {/* Quick Actions Bar */}
            <div className="mb-2 p-2 rounded-xl bg-slate-950/50 border border-slate-800 text-xs text-slate-400 flex items-center justify-between">
              <span>Quick Add:</span>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => slots.length > 0 && duplicateSlotRight(slots.length - 1)}
                  disabled={slots.length === 0}
                  className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-emerald-400 disabled:opacity-30 text-[11px] transition"
                  title="Duplicate the last bay to the right"
                >
                  +Right (D)
                </button>
                <button
                  onClick={() => slots.length > 0 && duplicateSlotDown(slots.length - 1)}
                  disabled={slots.length === 0}
                  className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-emerald-400 disabled:opacity-30 text-[11px] transition"
                  title="Duplicate the last bay downwards"
                >
                  +Down
                </button>
              </div>
            </div>

            {/* Slots Scrollable List */}
            <div className="flex-1 overflow-y-auto space-y-2 pr-1">
              {slots.length === 0 ? (
                <div className="text-center py-8 text-xs text-slate-500">
                  <p>No parking slots defined yet.</p>
                  <p className="mt-1">Drag with Box Tool or Row Lane Tool on the video frame to map bays with 100% precision.</p>
                </div>
              ) : (
                slots.map((slot, idx) => (
                  <div
                    key={slot.id || idx}
                    onClick={() => setSelectedSlotIndex(idx)}
                    onMouseEnter={() => setSelectedSlotIndex(idx)}
                    className={`p-2.5 rounded-xl border text-xs flex items-center justify-between cursor-pointer transition ${
                      selectedSlotIndex === idx
                        ? 'bg-emerald-950/40 border-emerald-500/50 text-white shadow-sm'
                        : 'bg-slate-950/40 border-slate-800 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <div>
                      <span className="font-semibold text-emerald-400">{slot.name}</span>
                      <span className="text-[10px] text-slate-500 block font-mono">Bounding Box</span>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          duplicateSlotRight(idx);
                        }}
                        className="text-slate-400 hover:text-emerald-400 p-1 rounded transition"
                        title="Duplicate to the right"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          removeSlot(idx);
                        }}
                        className="text-slate-500 hover:text-rose-400 p-1 rounded transition"
                        title="Delete Slot"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Launch Live Detection Button */}
            <div className="pt-3 border-t border-slate-800">
              <button
                onClick={onStartDetection}
                disabled={slots.length === 0}
                className="w-full py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-500 hover:from-emerald-500 hover:to-teal-400 text-white text-xs font-semibold shadow-lg shadow-emerald-900/40 flex items-center justify-center gap-2 transition disabled:opacity-40"
              >
                <Play className="w-4 h-4 fill-white" />
                <span>Start Live Detection ({slots.length} Slots)</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
