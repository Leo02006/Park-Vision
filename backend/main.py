import os
import uuid
import base64
import json
import asyncio
import mimetypes
from typing import List, Dict, Any, Optional
import cv2
import numpy as np
from shapely.geometry import Polygon, box
from fastapi import FastAPI, UploadFile, File, WebSocket, WebSocketDisconnect, HTTPException
from fastapi.responses import FileResponse
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from backend.detector import (
    ParkingDetector,
    build_slot_polygons,
    detect_aerial_vehicle_boxes,
    infer_parking_slot_grid,
    slot_has_vehicle,
    yolo_inference_size,
)

app = FastAPI(title="ParkVision API", version="1.0.0")

# Enable CORS for frontend development
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
UPLOAD_DIR = os.path.join(BASE_DIR, "uploads")
SAMPLES_DIR = os.path.join(BASE_DIR, "samples")
os.makedirs(UPLOAD_DIR, exist_ok=True)
os.makedirs(SAMPLES_DIR, exist_ok=True)

# Shared detector instance (auto-selects yolo11n_aerial.pt if trained, else yolo11n.pt)
detector = ParkingDetector(
    smoothing_window=8,
    iou_threshold=0.35
)

# Store video paths: video_id -> file_path
VIDEO_REGISTRY: Dict[str, str] = {}


def _restore_registry():
    """Scan uploads/ on startup so video IDs survive server restarts."""
    for fname in os.listdir(UPLOAD_DIR):
        full_path = os.path.join(UPLOAD_DIR, fname)
        if os.path.isfile(full_path) and fname.lower().endswith((".mp4", ".avi", ".mov", ".mkv")):
            vid_id = os.path.splitext(fname)[0]   # e.g. "vid_99afe52fbf"
            VIDEO_REGISTRY[vid_id] = full_path


_restore_registry()

def get_first_frame_base64(video_path: str):
    cap = cv2.VideoCapture(video_path)
    if not cap.isOpened():
        raise ValueError("Could not open video file.")
    ret, frame = cap.read()
    w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    fps = cap.get(cv2.CAP_PROP_FPS) or 24.0
    cap.release()

    if not ret or frame is None:
        raise ValueError("Could not read first frame from video.")

    _, buffer = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 85])
    b64_str = base64.b64encode(buffer).decode("utf-8")
    return f"data:image/jpeg;base64,{b64_str}", w, h, fps

@app.get("/api/health")
def health_check():
    return {"status": "ok", "app": "ParkVision API"}

@app.post("/api/upload")
async def upload_video(file: UploadFile = File(...)):
    if not file.filename.lower().endswith((".mp4", ".avi", ".mov", ".mkv")):
        raise HTTPException(status_code=400, detail="Only video files (.mp4, .avi, .mov) are supported.")

    video_id = f"vid_{uuid.uuid4().hex[:10]}"
    file_ext = os.path.splitext(file.filename)[1] or ".mp4"
    dest_path = os.path.join(UPLOAD_DIR, f"{video_id}{file_ext}")

    content = await file.read()
    with open(dest_path, "wb") as f:
        f.write(content)

    try:
        first_frame_b64, w, h, fps = get_first_frame_base64(dest_path)
    except Exception as e:
        if os.path.exists(dest_path):
            os.remove(dest_path)
        raise HTTPException(status_code=400, detail=f"Failed to decode video: {str(e)}")

    VIDEO_REGISTRY[video_id] = dest_path

    return {
        "video_id": video_id,
        "filename": file.filename,
        "width": w,
        "height": h,
        "fps": fps,
        "first_frame": first_frame_b64
    }

@app.get("/api/preset")
def get_sample_preset():
    """Returns sample preset coordinates and sample video ID."""
    sample_video_path = os.path.join(SAMPLES_DIR, "parking_sample.mp4")
    if not os.path.exists(sample_video_path):
        return {"error": "Sample video not generated yet"}

    video_id = "sample_default"
    VIDEO_REGISTRY[video_id] = sample_video_path
    first_frame_b64, w, h, fps = get_first_frame_base64(sample_video_path)

    # 4 Outer lot boundary corners for homography (top-left, top-right, bottom-right, bottom-left)
    lot_corners = [
        [20.0, 180.0],
        [1260.0, 180.0],
        [1260.0, 580.0],
        [20.0, 580.0]
    ]

    # Pre-defined parking slots (Top Row Bay A, Bottom Row Bay B)
    slots = [
        {'id': 'A1', 'name': 'Bay A1', 'points': [[30.0, 210.0], [130.0, 210.0], [130.0, 305.0], [30.0, 305.0]]},
        {'id': 'A2', 'name': 'Bay A2', 'points': [[175.0, 210.0], [260.0, 210.0], [260.0, 305.0], [175.0, 305.0]]},
        {'id': 'A3', 'name': 'Bay A3', 'points': [[320.0, 210.0], [400.0, 210.0], [400.0, 305.0], [320.0, 305.0]]},
        {'id': 'A4', 'name': 'Bay A4', 'points': [[450.0, 210.0], [530.0, 210.0], [530.0, 305.0], [450.0, 305.0]]},
        {'id': 'A5', 'name': 'Bay A5', 'points': [[580.0, 210.0], [660.0, 210.0], [660.0, 305.0], [580.0, 305.0]]},
        {'id': 'A6', 'name': 'Bay A6', 'points': [[720.0, 210.0], [805.0, 210.0], [805.0, 305.0], [720.0, 305.0]]},
        {'id': 'A7', 'name': 'Bay A7', 'points': [[860.0, 210.0], [945.0, 210.0], [945.0, 305.0], [860.0, 305.0]]},
        {'id': 'A8', 'name': 'Bay A8', 'points': [[995.0, 210.0], [1070.0, 210.0], [1070.0, 305.0], [995.0, 305.0]]},
        {'id': 'B1', 'name': 'Bay B1', 'points': [[115.0, 455.0], [200.0, 455.0], [200.0, 550.0], [115.0, 550.0]]},
        {'id': 'B2', 'name': 'Bay B2', 'points': [[280.0, 455.0], [370.0, 455.0], [370.0, 550.0], [280.0, 550.0]]},
        {'id': 'B3', 'name': 'Bay B3', 'points': [[475.0, 455.0], [570.0, 455.0], [570.0, 550.0], [475.0, 550.0]]},
        {'id': 'B4', 'name': 'Bay B4', 'points': [[660.0, 455.0], [750.0, 455.0], [750.0, 550.0], [660.0, 550.0]]}
    ]

    return {
        "video_id": video_id,
        "width": w,
        "height": h,
        "fps": fps,
        "first_frame": first_frame_b64,
        "lot_corners": lot_corners,
        "slots": slots
    }

@app.get("/api/video/{video_id}")
def get_video(video_id: str):
    video_path = VIDEO_REGISTRY.get(video_id)
    if not video_path or not os.path.isfile(video_path):
        raise HTTPException(status_code=404, detail="Video not found. Please re-upload.")
    return FileResponse(
        video_path,
        media_type=mimetypes.guess_type(video_path)[0] or "application/octet-stream",
    )

@app.post("/api/auto-detect-slots")
async def auto_detect_slots(payload: Dict[str, Any]):
    """
    Detect vehicles with YOLO or aerial contours, infer bay grids along rows/columns,
    and initialize each inferred bay as occupied or vacant.
    """
    video_id = payload.get("video_id")
    video_path = VIDEO_REGISTRY.get(video_id)

    # Dynamic lookup: scan uploads dir for a file matching the video_id stem
    if not video_path or not os.path.exists(video_path):
        for fname in os.listdir(UPLOAD_DIR):
            stem = os.path.splitext(fname)[0]
            if stem == video_id:
                video_path = os.path.join(UPLOAD_DIR, fname)
                VIDEO_REGISTRY[video_id] = video_path
                break

    if not video_path or not os.path.exists(video_path):
        raise HTTPException(status_code=404, detail="Uploaded video not found. Please re-upload.")

    cap = cv2.VideoCapture(video_path)
    ret, frame = cap.read()
    fw = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    fh = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    cap.release()

    if not ret or frame is None:
        raise HTTPException(status_code=400, detail="Could not read frame from video.")

    vehicle_detections = []
    detection_method = "yolo"

    # ── Phase 1: YOLO (works for perspective/angled parking footage) ──────────
    imgsz = yolo_inference_size(fw, fh)
    results = detector.model(frame, conf=0.18, imgsz=imgsz, verbose=False)[0]

    for b in results.boxes:
        cls_id = int(b.cls[0])
        if detector.is_custom_aerial or cls_id in [2, 3, 5, 7]:  # custom aerial or COCO vehicle classes
            vehicle_detections.append({
                "bbox": [float(value) for value in b.xyxy[0].cpu().numpy().tolist()],
                "confidence": float(b.conf[0].item()),
            })

    # ── Phase 2: OpenCV aerial fallback (top-down drone/CCTV footage) ─────────
    if not vehicle_detections:
        detection_method = "aerial_cv"
        vehicle_detections = [
            {"bbox": bbox, "confidence": 0.8}
            for bbox in detect_aerial_vehicle_boxes(frame)
        ]

    if not vehicle_detections:
        raise HTTPException(
            status_code=422,
            detail="Could not reliably detect parking spaces in this video. Use manual calibration or generate a grid.",
        )

    detections = [item["bbox"] for item in vehicle_detections]
    inferred_rows = infer_parking_slot_grid(detections, fw, fh)
    if inferred_rows:
        slot_rows = inferred_rows
    else:
        # With too few vehicles to infer a row, keep each detection editable.
        slot_rows = []
        for detection in vehicle_detections:
            x1, y1, x2, y2 = detection["bbox"]
            pad_x = (x2 - x1) * 0.08
            pad_y = (y2 - y1) * 0.08
            slot_rows.append([[
                round(max(0.0, x1 - pad_x), 1),
                round(max(0.0, y1 - pad_y), 1),
                round(min(float(fw), x2 + pad_x), 1),
                round(min(float(fh), y2 + pad_y), 1),
            ]])

    slot_polygon_rows = build_slot_polygons(frame, slot_rows, vertical_layout=fh > fw)

    all_slot_points = [
        point
        for row in slot_polygon_rows
        for polygon in row
        for point in polygon
    ]
    min_x = min(point[0] for point in all_slot_points)
    min_y = min(point[1] for point in all_slot_points)
    max_x = max(point[0] for point in all_slot_points)
    max_y = max(point[1] for point in all_slot_points)

    detected_region_area = max(0.0, max_x - min_x) * max(0.0, max_y - min_y)
    if detection_method == "aerial_cv" and detected_region_area < fw * fh * 0.05:
        raise HTTPException(
            status_code=422,
            detail="Auto-detected area is too small to map reliably. Use manual calibration or generate a grid.",
        )

    alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
    final_slots = []
    vehicle_polygons = [box(*vehicle["bbox"]) for vehicle in vehicle_detections]
    for r_idx, row in enumerate(slot_polygon_rows):
        row_char = alphabet[r_idx % len(alphabet)]
        for s_idx, points in enumerate(row):
            slot_polygon = Polygon(points)
            occupied = slot_has_vehicle(slot_polygon, vehicle_polygons)

            final_slots.append({
                'id': f'{row_char}{s_idx + 1}',
                'name': f'Bay {row_char}{s_idx + 1}',
                'points': points,
                'status': 'occupied' if occupied else 'vacant',
            })

    bx1 = max(0.0, min_x - fw * 0.04)
    by1 = max(0.0, min_y - fh * 0.04)
    bx2 = min(float(fw), max_x + fw * 0.04)
    by2 = min(float(fh), max_y + fh * 0.04)
    lot_corners = [
        [round(bx1, 1), round(by1, 1)],
        [round(bx2, 1), round(by1, 1)],
        [round(bx2, 1), round(by2, 1)],
        [round(bx1, 1), round(by2, 1)],
    ]

    return {
        "slots": final_slots,
        "lot_corners": lot_corners,
        "count": len(final_slots),
        "method": detection_method
    }

@app.post("/api/generate-grid")
def generate_grid_slots(payload: Dict[str, Any]):
    """
    Generates a uniform grid layout of parking slots across the lot.
    """
    fw = float(payload.get("width", 1280))
    fh = float(payload.get("height", 720))
    rows = int(payload.get("rows", 2))
    cols = int(payload.get("cols", 6))

    lot_corners = payload.get("lot_corners")
    if not lot_corners or len(lot_corners) < 4:
        # Default boundary
        bx1 = fw * 0.05
        by1 = fh * 0.20
        bx2 = fw * 0.95
        by2 = fh * 0.85
        lot_corners = [[bx1, by1], [bx2, by1], [bx2, by2], [bx1, by2]]

    slots = []
    alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'

    # Generate 2 rows (Bay A on top, Bay B on bottom) separated by a central driving lane
    row_height = (fh * 0.22)
    top_y = fh * 0.26
    bot_y = fh * 0.62

    slot_w = (fw * 0.85) / cols
    slot_gap = slot_w * 0.15
    actual_w = slot_w - slot_gap

    for r_idx in range(rows):
        row_char = alphabet[r_idx % len(alphabet)]
        base_y = top_y if r_idx == 0 else bot_y
        for c_idx in range(cols):
            x1 = fw * 0.07 + c_idx * slot_w
            x2 = x1 + actual_w
            y1 = base_y
            y2 = base_y + row_height
            slots.append({
                "id": f"{row_char}{c_idx+1}",
                "name": f"Bay {row_char}{c_idx+1}",
                "points": [
                    [round(x1, 1), round(y1, 1)],
                    [round(x2, 1), round(y1, 1)],
                    [round(x2, 1), round(y2, 1)],
                    [round(x1, 1), round(y2, 1)]
                ]
            })

    return {
        "slots": slots,
        "lot_corners": lot_corners
    }

@app.websocket("/ws/stream")
async def websocket_stream(websocket: WebSocket):
    await websocket.accept()
    print("WebSocket client connected")

    cap = None
    stream_task = None
    running = True

    try:
        # 1. Receive initial configuration
        init_data = await websocket.receive_json()
        video_id = init_data.get("video_id")
        slots = init_data.get("slots", [])
        lot_corners = init_data.get("lot_corners", [])
        try:
            start_time = max(0.0, float(init_data.get("start_time", 0.0)))
        except (TypeError, ValueError):
            start_time = 0.0
        if not np.isfinite(start_time):
            start_time = 0.0

        # Locate video path
        video_path = VIDEO_REGISTRY.get(video_id)
        if not video_path or not os.path.exists(video_path):
            # Fallback to sample video if available
            sample_path = os.path.join(SAMPLES_DIR, "parking_sample.mp4")
            if os.path.exists(sample_path):
                video_path = sample_path
            else:
                await websocket.send_json({"error": f"Video '{video_id}' not found."})
                await websocket.close()
                return

        cap = cv2.VideoCapture(video_path)
        if not cap.isOpened():
            await websocket.send_json({"error": "Failed to open video source."})
            await websocket.close()
            return

        detector.reset_buffers()
        source_fps = cap.get(cv2.CAP_PROP_FPS)
        if not np.isfinite(source_fps) or source_fps <= 0:
            source_fps = 24.0
        reported_frame_count = cap.get(cv2.CAP_PROP_FRAME_COUNT)
        total_frames = (
            int(reported_frame_count)
            if np.isfinite(reported_frame_count) and reported_frame_count > 0
            else 0
        )
        playback_start_frame = int(start_time * source_fps)
        if total_frames > 0:
            playback_start_frame = min(playback_start_frame, total_frames - 1)
        cap.set(cv2.CAP_PROP_POS_FRAMES, playback_start_frame)
        loop = asyncio.get_running_loop()
        playback_started = loop.time()
        playback_loop = playback_start_frame // total_frames if total_frames > 0 else 0
        last_frame_index = (
            playback_start_frame % total_frames - 1
            if total_frames > 0
            else playback_start_frame - 1
        )
        frame_idx = playback_start_frame

        async def listen_for_updates():
            nonlocal slots, lot_corners, running
            while running:
                try:
                    data = await websocket.receive_json()
                    if "slots" in data:
                        slots = data["slots"]
                    if "lot_corners" in data:
                        lot_corners = data["lot_corners"]
                        detector.reset_buffers()
                    if data.get("action") == "stop":
                        running = False
                except WebSocketDisconnect:
                    running = False
                    break
                except Exception:
                    break

        listener_task = asyncio.create_task(listen_for_updates())

        while running:
            # Follow wall-clock playback and skip stale frames if detection falls behind.
            elapsed = loop.time() - playback_started
            source_position = playback_start_frame + int(elapsed * source_fps)
            if total_frames > 0:
                current_loop, source_frame_index = divmod(source_position, total_frames)
                loop_changed = current_loop != playback_loop
                if loop_changed:
                    detector.reset_buffers()
                    playback_loop = current_loop
                    last_frame_index = -1
            else:
                source_frame_index = source_position
                loop_changed = False

            if source_frame_index <= last_frame_index:
                next_frame_time = (source_position - playback_start_frame + 1) / source_fps
                await asyncio.sleep(max(0.001, next_frame_time - (loop.time() - playback_started)))
                continue

            if loop_changed or source_frame_index > last_frame_index + 1:
                cap.set(cv2.CAP_PROP_POS_FRAMES, source_frame_index)

            ret, frame = cap.read()
            if not ret or frame is None:
                cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
                detector.reset_buffers()
                playback_started = loop.time()
                playback_start_frame = 0
                playback_loop = 0
                last_frame_index = -1
                continue

            last_frame_index = source_frame_index
            frame_idx = source_position + 1
            # Run detection & perspective projection
            annotated_frame, telemetry = detector.process_frame(
                frame=frame,
                slots=slots,
                lot_corners=lot_corners
            )

            # Encode annotated frame as JPEG
            encode_param = [int(cv2.IMWRITE_JPEG_QUALITY), 75]
            _, buffer = cv2.imencode(".jpg", annotated_frame, encode_param)
            frame_b64 = f"data:image/jpeg;base64,{base64.b64encode(buffer).decode('utf-8')}"

            # Stream payload
            payload = {
                "frame": frame_b64,
                "telemetry": telemetry,
                "frame_index": frame_idx
            }

            await websocket.send_json(payload)

            next_frame_time = (source_position - playback_start_frame + 1) / source_fps
            await asyncio.sleep(max(0.001, next_frame_time - (loop.time() - playback_started)))

        listener_task.cancel()

    except WebSocketDisconnect:
        print("WebSocket disconnected")
    except Exception as e:
        print(f"Error in stream: {e}")
    finally:
        if cap is not None and cap.isOpened():
            cap.release()
        try:
            await websocket.close()
        except Exception:
            pass

# Mount frontend production build with cache-busting for index.html
FRONTEND_DIST = os.path.join(os.path.dirname(BASE_DIR), "frontend", "dist")
if os.path.exists(FRONTEND_DIST):
    assets_dir = os.path.join(FRONTEND_DIST, "assets")
    if os.path.exists(assets_dir):
        app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

    @app.get("/{full_path:path}")
    async def serve_spa(full_path: str):
        file_path = os.path.join(FRONTEND_DIST, full_path)
        if full_path and os.path.exists(file_path) and os.path.isfile(file_path):
            return FileResponse(file_path)
        index_file = os.path.join(FRONTEND_DIST, "index.html")
        return FileResponse(
            index_file,
            headers={
                "Cache-Control": "no-cache, no-store, must-revalidate",
                "Pragma": "no-cache",
                "Expires": "0"
            }
        )

