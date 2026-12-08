import cv2
import math
import numpy as np
from ultralytics import YOLO
from shapely.geometry import Polygon, box
from collections import deque
from typing import List, Dict, Any, Tuple, Optional
import os

# Target COCO classes: 2: car, 3: motorcycle, 5: bus, 7: truck
TARGET_CLASSES = {2: "car", 3: "motorcycle", 5: "bus", 7: "truck"}


def yolo_inference_size(width: int, height: int) -> int:
    target = max(640, min(1280, max(width, height)))
    return min(1280, int(math.ceil(target / 32) * 32))


def slot_has_vehicle(slot_polygon: Polygon, vehicle_polygons: List[Polygon]) -> bool:
    slot_area = slot_polygon.area
    if slot_area <= 0:
        return False
    return any(
        slot_polygon.intersection(vehicle_polygon).area / slot_area >= 0.20
        for vehicle_polygon in vehicle_polygons
        if slot_polygon.intersects(vehicle_polygon)
    )


# ──────────────────────────────────────────────────────────────────────────────
# AERIAL DETECTOR  –  three-phase pipeline
#   Phase 1: detect individual vehicles (contours) → get size + position stats
#   Phase 2: cluster into row bands using Y-axis projection
#   Phase 3: build a uniform slot grid per row (slot width = median vehicle width)
#            so slots are regular, fixed-size bays — not raw vehicle bboxes
# ──────────────────────────────────────────────────────────────────────────────

def _find_vehicle_contours(gray: np.ndarray, fh: int, fw: int) -> list:
    """
    Returns raw vehicle candidate bounding boxes [x, y, w, h] from
    adaptive threshold + strict contour filtering.
    """
    blurred = cv2.GaussianBlur(gray, (5, 5), 0)

    # Two complementary thresholds (different block sizes catch different car colours)
    t1 = cv2.adaptiveThreshold(blurred, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C,
                                cv2.THRESH_BINARY_INV, 25, 12)
    t2 = cv2.adaptiveThreshold(blurred, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C,
                                cv2.THRESH_BINARY_INV, 51, 10)
    thresh = cv2.bitwise_or(t1, t2)

    k3 = cv2.getStructuringElement(cv2.MORPH_RECT, (3, 3))
    thresh = cv2.morphologyEx(thresh, cv2.MORPH_CLOSE, k3, iterations=2)
    thresh = cv2.morphologyEx(thresh, cv2.MORPH_OPEN,  k3, iterations=1)

    cnts, _ = cv2.findContours(thresh, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)

    # Heuristic vehicle size bounds for a typical 1280×720 aerial frame
    # (adjust proportionally if resolution differs)
    scale = max(fw, fh) / 1280.0
    min_w = max(8,  int(10 * scale))
    max_w = min(fw // 6, int(80 * scale))
    min_h = max(12, int(16 * scale))
    max_h = min(fh // 4, int(110 * scale))

    candidates = []
    for c in cnts:
        x, y, w, h = cv2.boundingRect(c)
        if not (min_w <= w <= max_w and min_h <= h <= max_h):
            continue
        aspect = max(w, h) / float(min(w, h))
        if not (1.1 <= aspect <= 4.5):
            continue
        actual_area = cv2.contourArea(c)
        fill = actual_area / (w * h) if w * h > 0 else 0
        if fill < 0.20:   # too hollow → road marking, shadow
            continue
        if w * h < 250:   # noise
            continue
        candidates.append([x, y, w, h])

    if not candidates:
        return []

    # Light NMS to remove extreme overlaps
    scores = [float(c[2] * c[3]) for c in candidates]
    indices = cv2.dnn.NMSBoxes(candidates, scores, 0.0, 0.40)
    result = []
    for i in indices:
        idx = int(i) if isinstance(i, (int, np.integer)) else int(i[0])
        result.append(candidates[idx])
    return result


def _cluster_rows(vehicles: list, fh: int) -> list:
    """
    Cluster vehicle boxes into individual, distinct car rows.
    Uses a tight vertical proximity threshold (fh * 0.035) so facing rows of cars
    are NOT merged into one row that slices through car hoods/trunks.
    """
    if not vehicles:
        return []

    tight_gap = max(24, int(fh * 0.035))
    vehicles_sorted = sorted(vehicles, key=lambda b: b[1] + b[3] / 2.0)
    raw_rows = []
    for b in vehicles_sorted:
        cy = b[1] + b[3] / 2.0
        placed = False
        for row in raw_rows:
            row_cy = sum(x[1] + x[3] / 2.0 for x in row) / len(row)
            if abs(row_cy - cy) < tight_gap:
                row.append(b)
                placed = True
                break
        if not placed:
            raw_rows.append([b])

    # Discard sparse rows with fewer than 3 vehicles
    return [r for r in raw_rows if len(r) >= 3]


def _cluster_columns(vehicles: list, fw: int) -> list:
    if not vehicles:
        return []

    tight_gap = max(24, int(fw * 0.035))
    vehicles_sorted = sorted(vehicles, key=lambda b: b[0] + b[2] / 2.0)
    raw_columns = []
    for b in vehicles_sorted:
        cx = b[0] + b[2] / 2.0
        placed = False
        for column in raw_columns:
            column_cx = sum(x[0] + x[2] / 2.0 for x in column) / len(column)
            if abs(column_cx - cx) < tight_gap:
                column.append(b)
                placed = True
                break
        if not placed:
            raw_columns.append([b])

    return [column for column in raw_columns if len(column) >= 3]


def _build_slot_grid(row_boxes: list, fw: int, fh: int) -> list:
    """
    Build a uniform parking slot grid for one detected row band.
    - Accurately respects vertical vs horizontal vehicle orientation
    - Detects gaps (e.g. driving thoroughfares down the center) and splits sections
      so slots never bridge across active driving lanes.
    Returns list of [x1, y1, x2, y2].
    """
    if not row_boxes:
        return []

    widths  = [b[2] for b in row_boxes]
    heights = [b[3] for b in row_boxes]
    med_w = np.median(widths)
    med_h = np.median(heights)

    # Orientation: are cars vertical (h > w) or horizontal (w > h)?
    is_vertical = med_h > med_w
    if is_vertical:
        slot_w = max(18, int(med_w * 1.08))
        slot_h = max(35, int(med_h * 1.10))
    else:
        slot_w = max(35, int(med_w * 1.08))
        slot_h = max(18, int(med_h * 1.10))

    y_centres = [b[1] + b[3] / 2.0 for b in row_boxes]
    row_cy = int(np.median(y_centres))
    y_top  = max(0, row_cy - slot_h // 2)
    y_bot  = min(fh, y_top + slot_h)

    # Detect gaps between vehicles in this row (e.g. driving lanes)
    xs_sorted = sorted(b[0] for b in row_boxes)
    sections = []
    curr_sec = [xs_sorted[0]]
    for x in xs_sorted[1:]:
        if x - curr_sec[-1] > (slot_w * 2.8):
            sections.append((min(curr_sec), max(curr_sec)))
            curr_sec = [x]
        else:
            curr_sec.append(x)
    sections.append((min(curr_sec), max(curr_sec)))

    slots = []
    for (sec_min, sec_max) in sections:
        sec_w = (sec_max - sec_min) + slot_w
        if sec_w < slot_w:
            continue
        n_slots = max(1, round(sec_w / slot_w))
        slot_w_actual = sec_w / n_slots

        for i in range(n_slots):
            sx1 = round(sec_min + i * slot_w_actual, 1)
            sx2 = round(sec_min + (i + 1) * slot_w_actual, 1)
            slots.append([sx1, float(y_top), sx2, float(y_bot)])

    return slots


def _build_vertical_slot_grid(column_boxes: list, fw: int, fh: int) -> list:
    if not column_boxes:
        return []

    widths = [b[2] for b in column_boxes]
    heights = [b[3] for b in column_boxes]
    slot_w = max(18, int(np.median(widths) * 1.08))
    slot_h = max(35, int(np.median(heights) * 1.08))
    center_x = float(np.median([b[0] + b[2] / 2.0 for b in column_boxes]))
    x1 = max(0.0, center_x - slot_w / 2.0)
    x2 = min(float(fw), center_x + slot_w / 2.0)

    boxes_sorted = sorted(column_boxes, key=lambda b: b[1])
    sections = []
    current_section = [boxes_sorted[0]]
    for box_item in boxes_sorted[1:]:
        if box_item[1] - current_section[-1][1] > slot_h * 2.8:
            sections.append(current_section)
            current_section = [box_item]
        else:
            current_section.append(box_item)
    sections.append(current_section)

    slots = []
    for section in sections:
        section_top = min(b[1] for b in section)
        section_bottom = max(b[1] + b[3] for b in section)
        section_height = section_bottom - section_top
        slot_count = max(1, round(section_height / slot_h))
        slot_height = section_height / slot_count

        for index in range(slot_count):
            y1 = max(0.0, section_top + index * slot_height)
            y2 = min(float(fh), section_top + (index + 1) * slot_height)
            slots.append([round(x1, 1), round(y1, 1), round(x2, 1), round(y2, 1)])

    return slots


def estimate_parking_row_angle(
    frame: np.ndarray,
    slot_boxes: List[List[float]],
    vertical_layout: bool = False,
) -> float:
    if not slot_boxes:
        return 0.0

    fh, fw = frame.shape[:2]
    widths = [box[2] - box[0] for box in slot_boxes]
    heights = [box[3] - box[1] for box in slot_boxes]
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)

    if vertical_layout:
        pad = max(12, int(np.median(widths) * 0.35))
        x1 = max(0, int(min(box[0] for box in slot_boxes) - pad))
        x2 = min(fw, int(max(box[2] for box in slot_boxes) + pad))
        roi = gray[:, x1:x2]
    else:
        pad = max(12, int(np.median(heights) * 0.35))
        y1 = max(0, int(min(box[1] for box in slot_boxes) - pad))
        y2 = min(fh, int(max(box[3] for box in slot_boxes) + pad))
        roi = gray[y1:y2, :]

    edges = cv2.Canny(roi, 50, 150, apertureSize=3)
    min_dimension = min(fw, fh)
    lines = cv2.HoughLinesP(
        edges,
        1,
        np.pi / 180,
        threshold=max(20, int(min_dimension * 0.025)),
        minLineLength=max(20, int(min_dimension * 0.04)),
        maxLineGap=max(8, int(min_dimension * 0.012)),
    )
    if lines is None:
        return 0.0

    angle_bins = {}
    for line in lines.reshape(-1, 4):
        x1, y1, x2, y2 = [int(value) for value in line]
        dx = x2 - x1
        dy = y2 - y1
        if dx < 0:
            dx, dy = -dx, -dy
        angle = math.degrees(math.atan2(dy, dx))
        if not 18 <= abs(angle) <= 80:
            continue

        length = math.hypot(dx, dy)
        bin_id = round(angle / 5)
        angle_bins.setdefault(bin_id, []).append((angle, length))

    if not angle_bins:
        return 0.0

    dominant_lines = max(angle_bins.values(), key=lambda values: sum(length for _, length in values))
    minimum_line_support = max(6, math.ceil(len(slot_boxes) * 0.5))
    if len(dominant_lines) < minimum_line_support:
        return 0.0
    return sum(angle * length for angle, length in dominant_lines) / sum(
        length for _, length in dominant_lines
    )


def build_slot_polygons(
    frame: np.ndarray,
    slot_rows: List[List[List[float]]],
    vertical_layout: bool = False,
) -> List[List[List[List[float]]]]:
    """Convert inferred slot rectangles into row-aligned parallelograms."""
    fh, fw = frame.shape[:2]
    polygon_rows = []
    for row in slot_rows:
        angle = estimate_parking_row_angle(frame, row, vertical_layout=vertical_layout)
        shear = 1.0 / math.tan(math.radians(angle)) if angle else 0.0
        row_polygons = []
        for x1, y1, x2, y2 in row:
            shift_x = (y2 - y1) * shear
            max_shift = (x2 - x1) * 1.5
            shift_x = min(max(shift_x, -max_shift), max_shift)
            row_polygons.append([
                [x1, y1],
                [x2, y1],
                [min(float(fw), x2 + shift_x), y2],
                [max(0.0, x1 + shift_x), y2],
            ])
        polygon_rows.append(row_polygons)
    return polygon_rows


def detect_aerial_vehicle_boxes(frame: np.ndarray) -> list:
    """Return raw aerial vehicle candidates as [x1, y1, x2, y2] boxes."""
    fh, fw = frame.shape[:2]
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    return [
        [float(x), float(y), float(x + w), float(y + h)]
        for x, y, w, h in _find_vehicle_contours(gray, fh, fw)
    ]


def infer_parking_slot_grid(
    vehicle_boxes: List[List[float]],
    fw: int,
    fh: int,
) -> List[List[List[float]]]:
    """Infer slot grids along detected vehicle rows or columns, including empty gaps."""
    row_boxes = []
    for x1, y1, x2, y2 in vehicle_boxes:
        x1 = float(np.clip(x1, 0, fw))
        y1 = float(np.clip(y1, 0, fh))
        x2 = float(np.clip(x2, 0, fw))
        y2 = float(np.clip(y2, 0, fh))
        if x2 > x1 and y2 > y1:
            row_boxes.append([x1, y1, x2 - x1, y2 - y1])

    if fh > fw:
        columns = _cluster_columns(row_boxes, fw)
        if columns:
            return [_build_vertical_slot_grid(column, fw, fh) for column in columns]

    rows = _cluster_rows(row_boxes, fh)
    if rows:
        return [_build_slot_grid(row, fw, fh) for row in rows]

    columns = _cluster_columns(row_boxes, fw)
    return [_build_vertical_slot_grid(column, fw, fh) for column in columns]


def detect_aerial_slots_grid(frame: np.ndarray) -> list:
    """
    Three-phase aerial top-down parking slot grid generator.
    Phase 1 – detect individual vehicle contours
    Phase 2 – cluster into row bands
    Phase 3 – fit a uniform slot grid per row (consistent slot dimensions)
    Returns list of slot dicts: { type, confidence, bbox:[x1,y1,x2,y2], ground_point, top_point }
    """
    fh, fw = frame.shape[:2]
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)

    raw_boxes = _find_vehicle_contours(gray, fh, fw)
    if not raw_boxes:
        return []

    rows = _cluster_rows(raw_boxes, fh)
    if not rows:
        return []

    out = []
    for row in rows:
        slot_rects = _build_slot_grid(row, fw, fh)
        for (x1, y1, x2, y2) in slot_rects:
            cx = (x1 + x2) / 2.0
            out.append({
                "type": "car",
                "confidence": 0.80,
                "bbox": [float(x1), float(y1), float(x2), float(y2)],
                "ground_point": [round(cx, 1), round(float(y2), 1)],
                "top_point":    [round(cx, 1), round(float((y1 + y2) / 2), 1)]
            })
    return out


# Alias for backward compatibility
detect_aerial_vehicles = detect_aerial_slots_grid


def detect_parked_vehicles_aerial(frame: np.ndarray, H: Optional[np.ndarray] = None) -> list:
    """
    Detects actual individual parked cars in aerial / top-down video footage
    using contour and adaptive threshold analysis.
    Returns list of vehicle dicts:
      { type: 'car', confidence: 0.85, is_moving: False, bbox: [x1,y1,x2,y2], ground_point, top_point }
    """
    fh, fw = frame.shape[:2]
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    raw_boxes = _find_vehicle_contours(gray, fh, fw)

    vehicles = []
    for (x, y, w, h) in raw_boxes:
        cx = x + w / 2.0
        cy_bot = float(y + h)
        top_pt = [round(cx, 1), round(cy_bot, 1)]
        if H is not None:
            pts_arr = np.array([[[cx, cy_bot]]], dtype=np.float32)
            try:
                trans = cv2.perspectiveTransform(pts_arr, H)[0][0]
                top_pt = [round(float(trans[0]), 1), round(float(trans[1]), 1)]
            except Exception:
                pass

        vehicles.append({
            "type": "car",
            "confidence": 0.85,
            "is_moving": False,
            "bbox": [float(x), float(y), float(x + w), float(y + h)],
            "ground_point": [round(cx, 1), round(cy_bot, 1)],
            "top_point": top_pt
        })
    return vehicles


def _merge_nearby_boxes(boxes: List[List[int]], pad: int = 24) -> List[List[int]]:
    """Merge overlapping or nearby [x1, y1, x2, y2] boxes into single vehicle boxes."""
    if not boxes:
        return []
    merged = [list(b) for b in boxes]
    changed = True
    while changed:
        changed = False
        next_boxes = []
        used = [False] * len(merged)
        for i in range(len(merged)):
            if used[i]:
                continue
            x1, y1, x2, y2 = merged[i]
            used[i] = True
            for j in range(i + 1, len(merged)):
                if used[j]:
                    continue
                ax1, ay1, ax2, ay2 = merged[j]
                if not (x2 + pad < ax1 or ax2 + pad < x1 or y2 + pad < ay1 or ay2 + pad < y1):
                    x1 = min(x1, ax1)
                    y1 = min(y1, ay1)
                    x2 = max(x2, ax2)
                    y2 = max(y2, ay2)
                    used[j] = True
                    changed = True
            next_boxes.append([x1, y1, x2, y2])
        merged = next_boxes
    return merged


def detect_moving_vehicles(frame: np.ndarray, bg_subtractor: cv2.BackgroundSubtractor, H: Optional[np.ndarray] = None) -> list:
    """
    Detects moving cars in surveillance footage using background subtraction,
    morphological closing, and box merging so each moving car is tracked as one box.
    Returns list of moving vehicle dicts:
      { type: 'car', confidence: 0.95, is_moving: True, bbox: [x1,y1,x2,y2], ground_point, top_point }
    """
    fh, fw = frame.shape[:2]
    fgmask = bg_subtractor.apply(frame)
    k_open = cv2.getStructuringElement(cv2.MORPH_RECT, (5, 5))
    k_close_sz = max(15, min(35, int(min(fw, fh) * 0.025) | 1))
    k_close = cv2.getStructuringElement(cv2.MORPH_RECT, (k_close_sz, k_close_sz))
    clean = cv2.morphologyEx(fgmask, cv2.MORPH_OPEN, k_open)
    clean = cv2.morphologyEx(clean, cv2.MORPH_CLOSE, k_close, iterations=2)

    cnts, _ = cv2.findContours(clean, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    min_area = max(400, int(fw * fh * 0.0005))
    max_area = int(fw * fh * 0.25)
    raw_boxes = []
    for c in cnts:
        x, y, w, h = cv2.boundingRect(c)
        if w * h >= min_area // 2 and w >= 16 and h >= 16:
            raw_boxes.append([x, y, x + w, y + h])

    merge_pad = max(18, int(min(fw, fh) * 0.025))
    merged_boxes = _merge_nearby_boxes(raw_boxes, pad=merge_pad)

    moving = []
    for (x1, y1, x2, y2) in merged_boxes:
        w = x2 - x1
        h = y2 - y1
        area = w * h
        if min_area <= area <= max_area and w <= fw * 0.65 and h <= fh * 0.65:
            aspect = max(w, h) / float(max(1, min(w, h)))
            if aspect <= 4.5:
                cx = x1 + w / 2.0
                cy_bot = float(y2)
                top_pt = [round(cx, 1), round(cy_bot, 1)]
                if H is not None:
                    pts_arr = np.array([[[cx, cy_bot]]], dtype=np.float32)
                    try:
                        trans = cv2.perspectiveTransform(pts_arr, H)[0][0]
                        top_pt = [round(float(trans[0]), 1), round(float(trans[1]), 1)]
                    except Exception:
                        pass

                moving.append({
                    "type": "car",
                    "confidence": 0.95,
                    "is_moving": True,
                    "bbox": [float(x1), float(y1), float(x2), float(y2)],
                    "ground_point": [round(cx, 1), round(cy_bot, 1)],
                    "top_point": top_pt
                })
    return moving



class ParkingDetector:
    def __init__(self, model_path: Optional[str] = None, smoothing_window: int = 4, iou_threshold: float = 0.35, inference_interval: int = 2):
        if model_path is None:
            # Prefer fine-tuned aerial vehicle weights for top-down footage,
            # then the ParkVision space classifier, then the COCO model.
            base = os.path.dirname(__file__)
            parkvision_weights = os.path.join(base, "ParkVision_best.pt")
            aerial_weights = os.path.join(base, "yolo11n_aerial.pt")
            local_weights = os.path.join(base, "yolo11n.pt")
            if os.path.exists(aerial_weights):
                model_path = aerial_weights
            elif os.path.exists(parkvision_weights):
                model_path = parkvision_weights
            elif os.path.exists(local_weights):
                model_path = local_weights
            else:
                model_path = "yolo11n.pt"

        print(f"Loading YOLO model from {model_path}...")
        self.model = YOLO(model_path)
        self.is_custom_aerial = len(getattr(self.model, "names", {})) <= 4
        # True when the loaded model is the trained ParkVision model
        # (classes: space-empty, space-occupied)
        self.is_parkvision = "space-occupied" in getattr(self.model, "names", {}).values()
        self.vehicle_fallback_model: Optional[YOLO] = None
        self.smoothing_window = smoothing_window
        self.iou_threshold = iou_threshold
        self.inference_interval = inference_interval
        self.frame_count = 0
        self.cached_vehicles = []
        self.cached_polygons = []

        # Buffer to store frame history for each slot {slot_id: deque([bool, ...], maxlen=8)}
        self.slot_buffers: Dict[str, deque] = {}

        # MOG2 background subtractor for moving vehicle & motion detection
        self.bg_subtractor = cv2.createBackgroundSubtractorMOG2(history=50, varThreshold=25, detectShadows=False)

        # Homography cache
        self.H_matrix: Optional[np.ndarray] = None
        self.last_corners: Optional[List[List[float]]] = None
        self.last_frame_dims: Optional[Tuple[int, int]] = None

        # Map dimensions (dynamically matched to video aspect ratio)
        self.map_w = 960
        self.map_h = 540

    def reset_buffers(self):
        """Reset smoothing history and motion subtractor."""
        self.slot_buffers.clear()
        self.H_matrix = None
        self.last_corners = None
        self.last_frame_dims = None
        self.frame_count = 0
        self.cached_vehicles = []
        self.cached_polygons = []
        self.bg_subtractor = cv2.createBackgroundSubtractorMOG2(history=50, varThreshold=25, detectShadows=False)

    def compute_homography(self, lot_corners: List[List[float]], frame_w: int, frame_h: int) -> np.ndarray:
        """
        Compute perspective transform matrix from camera view to 2D top-down view,
        preserving the exact aspect ratio of the source video frame.
        lot_corners: 4 points [top-left, top-right, bottom-right, bottom-left]
        """
        if (
            self.last_corners == lot_corners
            and self.last_frame_dims == (frame_w, frame_h)
            and self.H_matrix is not None
        ):
            return self.H_matrix

        # Match 2D top-view dimensions to exact source video aspect ratio
        if frame_w >= frame_h:
            self.map_w = 960
            self.map_h = max(1, int(round(960.0 * frame_h / max(1, frame_w))))
        else:
            self.map_h = 800
            self.map_w = max(1, int(round(800.0 * frame_w / max(1, frame_h))))

        margin_x = round(self.map_w * 0.04, 1)
        margin_y = round(self.map_h * 0.06, 1)
        dst_pts = np.float32([
            [margin_x, margin_y],
            [self.map_w - margin_x, margin_y],
            [self.map_w - margin_x, self.map_h - margin_y],
            [margin_x, self.map_h - margin_y]
        ])

        if lot_corners and len(lot_corners) == 4:
            src_pts = np.float32(lot_corners)
        else:
            # Default to full frame if no corners provided
            src_pts = np.float32([
                [0, 0],
                [frame_w, 0],
                [frame_w, frame_h],
                [0, frame_h]
            ])

        H, _ = cv2.findHomography(src_pts, dst_pts)
        if H is None:
            # Fallback identity scaling
            sx = self.map_w / max(1, frame_w)
            sy = self.map_h / max(1, frame_h)
            H = np.array([[sx, 0, 0], [0, sy, 0], [0, 0, 1]], dtype=np.float32)

        self.H_matrix = H
        self.last_corners = lot_corners
        self.last_frame_dims = (frame_w, frame_h)
        return H

    def transform_points(self, points: List[List[float]], H: np.ndarray) -> List[List[float]]:
        """Transform a list of [x, y] coordinates using homography matrix."""
        if H is None or len(points) == 0:
            return points
        pts_arr = np.array(points, dtype=np.float32).reshape(-1, 1, 2)
        try:
            transformed = cv2.perspectiveTransform(pts_arr, H)
            res = []
            for pt in transformed[:, 0, :]:
                x = float(np.clip(pt[0], 0, self.map_w))
                y = float(np.clip(pt[1], 0, self.map_h))
                res.append([round(x, 1), round(y, 1)])
            return res
        except Exception:
            return points

    def _detect_vehicles(
        self,
        model: YOLO,
        frame: np.ndarray,
        H: np.ndarray,
        fw: int,
        fh: int,
        conf_threshold: float,
        space_model: bool = False,
        include_all_classes: bool = False,
    ) -> list:
        imgsz = yolo_inference_size(fw, fh)
        results = model(frame, conf=conf_threshold, imgsz=imgsz, verbose=False)[0]
        vehicles = []
        max_box_area = 0.25 * fw * fh

        for box_item in results.boxes:
            cls_id = int(box_item.cls[0].item())
            class_name = model.names[cls_id]
            if space_model:
                keep = class_name == "space-occupied"
            else:
                keep = include_all_classes or cls_id in TARGET_CLASSES
            if not keep:
                continue

            confidence = float(box_item.conf[0].item())
            x1, y1, x2, y2 = box_item.xyxy[0].cpu().numpy().tolist()
            if (x2 - x1) * (y2 - y1) > max_box_area:
                continue

            ground_x = (x1 + x2) / 2.0
            ground_y = y2
            vehicles.append({
                "type": "occupied-space" if space_model else TARGET_CLASSES.get(cls_id, "car"),
                "confidence": round(confidence, 2),
                "is_moving": False,
                "bbox": [round(x1, 1), round(y1, 1), round(x2, 1), round(y2, 1)],
                "ground_point": [round(ground_x, 1), round(ground_y, 1)],
                "top_point": self.transform_points([[ground_x, ground_y]], H)[0],
            })

        return vehicles

    def process_frame(
        self,
        frame: np.ndarray,
        slots: List[Dict[str, Any]],
        lot_corners: Optional[List[List[float]]] = None,
        conf_threshold: float = 0.25
    ) -> Tuple[np.ndarray, Dict[str, Any]]:
        """
        Processes a single video frame:
        1. Runs MOG2 motion detection to track all moving vehicles.
        2. Runs YOLO detection (or aerial vehicle contours) for parked vehicles.
           With the ParkVision model, only 'space-occupied' detections are kept.
        3. Fuses moving and stationary vehicles.
        4. Calculates slot overlap with vehicle bounding boxes using Shapely.
           When a moving car's bounding box meets a vacant space's bounding box,
           it turns RED and OCCUPIED immediately.
        5. Calculates 2D homography projection onto 600x800 top view.
        6. Draws translucent overlays, motion badges, and slot labels onto frame.
        7. Returns annotated frame and live telemetry JSON data.
        """
        fh, fw = frame.shape[:2]
        self.frame_count += 1

        # 1. Compute homography
        H = self.compute_homography(lot_corners or [], fw, fh)

        # 2. Motion Detection (runs every frame to ensure smooth car motion tracking)
        moving_vehicles = []
        if self.frame_count >= 5:  # allow MOG2 5 frames to calibrate background
            moving_vehicles = detect_moving_vehicles(frame, self.bg_subtractor, H)

        # 3. Stationary / Parked Vehicle Detection (YOLO)
        if self.frame_count % self.inference_interval == 0 or self.frame_count == 1:
            self.cached_vehicles = self._detect_vehicles(
                self.model,
                frame,
                H,
                fw,
                fh,
                conf_threshold=min(conf_threshold, 0.20),
                space_model=self.is_parkvision,
                include_all_classes=self.is_custom_aerial and not self.is_parkvision,
            )
            if self.is_parkvision:
                if self.vehicle_fallback_model is None:
                    fallback_path = os.path.join(os.path.dirname(__file__), "yolo11n.pt")
                    if os.path.isfile(fallback_path):
                        self.vehicle_fallback_model = YOLO(fallback_path)
                if self.vehicle_fallback_model is not None:
                    vehicle_detections = self._detect_vehicles(
                        self.vehicle_fallback_model,
                        frame,
                        H,
                        fw,
                        fh,
                        conf_threshold=0.15,
                    )
                    # Merge custom occupied-space detections with COCO vehicle detections.
                    # COCO detections cover every frame; custom detections add the
                    # parking-space model's direct occupied-space evidence.
                    merged = list(self.cached_vehicles)
                    for vehicle in vehicle_detections:
                        vx1, vy1, vx2, vy2 = vehicle["bbox"]
                        vehicle_poly = box(vx1, vy1, vx2, vy2)
                        duplicate = False
                        for existing in merged:
                            ex1, ey1, ex2, ey2 = existing["bbox"]
                            existing_poly = box(ex1, ey1, ex2, ey2)
                            inter = vehicle_poly.intersection(existing_poly).area
                            union = vehicle_poly.union(existing_poly).area
                            iou = inter / union if union > 0 else 0.0
                            if iou >= 0.50:
                                duplicate = True
                                break
                        if not duplicate:
                            merged.append(vehicle)
                    self.cached_vehicles = merged

        stationary_vehicles = self.cached_vehicles

        # 4. Combine moving vehicles and stationary vehicles
        # Deduplicate: if a moving vehicle overlaps a stationary box, keep the moving vehicle
        all_detected_vehicles = list(moving_vehicles)
        moving_polys = [box(v["bbox"][0], v["bbox"][1], v["bbox"][2], v["bbox"][3]) for v in moving_vehicles]

        for sv in stationary_vehicles:
            bx1, by1, bx2, by2 = sv["bbox"]
            s_poly_v = box(bx1, by1, bx2, by2)
            # Only add if it doesn't overlap heavily with an already-tracked moving car
            overlaps_moving = any(s_poly_v.intersection(mp).area / max(1.0, s_poly_v.area) > 0.40 for mp in moving_polys)
            if not overlaps_moving:
                all_detected_vehicles.append(sv)

        stationary_vehicle_polygons = [
            box(*vehicle["bbox"])
            for vehicle in all_detected_vehicles
            if not vehicle.get("is_moving", False)
        ]

        # Build Shapely polygons for slot occupancy testing
        vehicle_polygons = []
        for v in all_detected_vehicles:
            bx1, by1, bx2, by2 = v["bbox"]
            is_moving = v.get("is_moving", False)
            if is_moving:
                v_poly = box(bx1, by1, bx2, by2)
            else:
                # For parked cars, use central footprint so neighboring bays aren't clipped
                pad_y = (by2 - by1) * 0.10
                pad_x = (bx2 - bx1) * 0.08
                v_poly = box(bx1 + pad_x, by1 + pad_y, bx2 - pad_x, by2 - pad_y)
            vehicle_polygons.append((v_poly, v.get("type", "car"), v.get("confidence", 0.8), is_moving))

        # 5. Check Slot Occupancy with Shapely + Slot-Interior Visual Analysis + Smoothing
        slot_statuses = []
        top_view_slots = []
        total_slots = len(slots)
        occupied_count = 0

        # Overlay for translucent polygons
        overlay = frame.copy()

        for idx, slot in enumerate(slots):
            slot_id = str(slot.get("id", f"slot_{idx+1}"))
            slot_name = slot.get("name", f"P{idx+1}")
            points = slot.get("points", [])

            if len(points) < 3:
                continue

            try:
                s_poly = Polygon(points)
                if not s_poly.is_valid:
                    s_poly = s_poly.buffer(0)
            except Exception:
                continue

            max_iou = 0.0
            max_coverage = 0.0
            detected_type = None
            detected_confidence = 0.0
            slot_has_moving_car = False

            for v_poly, v_type, v_confidence, is_moving in vehicle_polygons:
                if not s_poly.intersects(v_poly):
                    continue
                try:
                    inter_area = s_poly.intersection(v_poly).area
                    union_area = s_poly.union(v_poly).area
                    iou = inter_area / union_area if union_area > 0 else 0.0
                    cov = inter_area / max(1.0, s_poly.area)

                    if iou > max_iou:
                        max_iou = iou
                    if cov > max_coverage:
                        max_coverage = cov
                        detected_type = v_type
                        detected_confidence = v_confidence
                    if is_moving and (cov >= 0.25 or iou >= 0.20):
                        slot_has_moving_car = True
                except Exception:
                    pass

            yolo_occupied = (
                max_iou >= 0.25
                or max_coverage >= 0.35
                or slot_has_vehicle(s_poly, stationary_vehicle_polygons)
            )
            raw_occupied = slot_has_moving_car or yolo_occupied

            # 6. Smoothing Buffer
            # If a moving car entered the slot, respond immediately (rapid detection)
            if slot_id not in self.slot_buffers:
                self.slot_buffers[slot_id] = deque(maxlen=self.smoothing_window)

            if slot_has_moving_car:
                # Instantaneous occupied status when a moving car meets the space!
                self.slot_buffers[slot_id].clear()
                self.slot_buffers[slot_id].append(True)
                is_occupied = True
            else:
                self.slot_buffers[slot_id].append(raw_occupied)
                buf = self.slot_buffers[slot_id]
                is_occupied = (sum(buf) > (len(buf) / 2.0))

            if is_occupied:
                occupied_count += 1
                status = "occupied"
                poly_color = (30, 30, 220)       # Translucent Red in BGR
                border_color = (0, 0, 255)       # Solid Red
            else:
                status = "vacant"
                poly_color = (30, 200, 50)       # Translucent Green in BGR
                border_color = (0, 255, 60)      # Solid Green

            # 7. Transform slot polygon to 2D Top View
            top_points = self.transform_points(points, H)
            top_view_slots.append({
                "id": slot_id,
                "name": slot_name,
                "status": status,
                "points": top_points
            })

            # 8. Draw on Camera Frame
            pts_np = np.array(points, dtype=np.int32).reshape((-1, 1, 2))
            cv2.fillPoly(overlay, [pts_np], poly_color)
            cv2.polylines(frame, [pts_np], isClosed=True, color=border_color, thickness=2)

            # Center text for slot ID and status
            cx = int(sum(p[0] for p in points) / len(points))
            cy = int(sum(p[1] for p in points) / len(points))

            # Small background pill for slot text
            text = f"{slot_name}"
            if slot_has_moving_car:
                subtext = "MOVING CAR"
            elif is_occupied:
                subtext = "OCCUPIED"
            else:
                subtext = "VACANT"

            (tw, th), _ = cv2.getTextSize(text, cv2.FONT_HERSHEY_SIMPLEX, 0.45, 1)
            cv2.rectangle(frame, (cx - tw // 2 - 4, cy - th - 3), (cx + tw // 2 + 4, cy + 5), (15, 23, 42), -1)
            cv2.putText(frame, text, (cx - tw // 2, cy + 1), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (255, 255, 255), 1)

            slot_statuses.append({
                "id": slot_id,
                "name": slot_name,
                "status": status,
                "iou": round(float(max_iou), 2),
                "coverage": round(float(max_coverage), 2),
                "vehicle_type": detected_type,
                "confidence": round(float(detected_confidence), 2),
                "is_moving_car": slot_has_moving_car
            })

        # Apply overlay alpha blending (alpha = 0.35)
        cv2.addWeighted(overlay, 0.35, frame, 0.65, 0, frame)

        # Draw detected vehicle bounding boxes with motion indicators
        for v in all_detected_vehicles:
            bx1, by1, bx2, by2 = [int(c) for c in v["bbox"]]
            is_moving = v.get("is_moving", False)
            gx, gy = int(v["ground_point"][0]), int(v["ground_point"][1])

            if is_moving:
                # Vibrant Amber/Orange glowing bounding box for moving car
                cv2.rectangle(frame, (bx1, by1), (bx2, by2), (0, 165, 255), 2)
                # Motion indicator pill
                badge_text = "MOVING CAR"
                (bw, bh), _ = cv2.getTextSize(badge_text, cv2.FONT_HERSHEY_SIMPLEX, 0.40, 1)
                cv2.rectangle(frame, (bx1, max(0, by1 - bh - 6)), (bx1 + bw + 8, max(bh + 6, by1)), (0, 140, 255), -1)
                cv2.putText(frame, badge_text, (bx1 + 4, max(bh + 2, by1 - 3)), cv2.FONT_HERSHEY_SIMPLEX, 0.40, (255, 255, 255), 1)
                cv2.circle(frame, (gx, gy), 5, (0, 215, 255), -1)
                cv2.circle(frame, (gx, gy), 8, (0, 165, 255), 1)
            else:
                # Stationary car box
                cv2.rectangle(frame, (bx1, by1), (bx2, by2), (255, 200, 0), 1)
                cv2.circle(frame, (gx, gy), 3, (0, 255, 255), -1)

        vacant_count = total_slots - occupied_count
        occupancy_rate = round((occupied_count / total_slots * 100), 1) if total_slots > 0 else 0.0

        telemetry = {
            "total": total_slots,
            "occupied": occupied_count,
            "vacant": vacant_count,
            "occupancy_rate": occupancy_rate,
            "moving_vehicles_count": len(moving_vehicles),
            "slot_statuses": slot_statuses,
            "top_view_slots": top_view_slots,
            "vehicle_positions": all_detected_vehicles,
            "map_dimensions": {"width": self.map_w, "height": self.map_h}
        }

        return frame, telemetry