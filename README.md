# ParkVision – AI-Powered Smart Parking 🚗🅿️

A modern full-stack web application for automated smart parking occupancy detection and real-time 2D top-view road map telemetry.

Built with **FastAPI**, **Ultralytics YOLO11**, **OpenCV**, **Shapely**, **React 19**, **Vite**, and **Tailwind CSS**.

---

## ✨ Features

1. **YOLO11n Vehicle Detection**:
   - Detects cars, motorcycles, buses, and trucks (COCO classes 2, 3, 5, 7) using pre-trained `yolo11n.pt`.
   - Small-vehicle optimization for aerial and surveillance cameras up to 1280px resolution.

2. **Shapely Polygon IoU Overlap**:
   - Checks polygon intersection between parking slot boundaries and detected vehicle ground footprints.
   - Computes both **IoU (> 0.35 = Occupied, else Vacant)** and slot coverage percentage.

3. **8-Frame Temporal Smoothing Buffer**:
   - Maintains an 8-frame sliding history window per slot.
   - Uses majority voting to completely eliminate single-frame flickering or momentary camera occlusions.

4. **Homography & 2D Top-View Perspective Mapping**:
   - Uses `cv2.findHomography` and `cv2.perspectiveTransform` on 4 calibrated outer lot corners.
   - Maps angled camera perspective slots and moving vehicle ground points directly onto a normalized 2D top-view road map (600x800).

5. **Interactive Calibration HTML5 Canvas (Step 1)**:
   - Upload any `.mp4` surveillance video or click **"Load Sample Preset"** for an instant 1-click demo.
   - Interactively define the 4 outer boundary corners and 4-point polygons for each parking slot.
   - Drag handles to fine-tune polygon vertices with real-time feedback.

6. **Live Split-Screen Dashboard (Step 2)**:
   - **Top KPI Cards**: Total Slots, Vacant (Green glow), Occupied (Red glow), Occupancy Rate (%), and Live FPS telemetry.
   - **Left Panel**: Live annotated camera video stream over WebSockets with translucent green/red slot overlays and bounding boxes.
   - **Right Panel**: Auto-generated 2D top-down parking station road map (600x800) with driving lanes, directional arrows, glowing bays, and live vehicle sprites.
   - **Telemetry Matrix**: Real-time table displaying slot IDs, status, IoU overlap %, coverage %, and vehicle classifications.

---

## 📁 Project Structure

```
parkvision/
├── backend/
│   ├── detector.py          # YOLO11n + Shapely IoU + 8-frame buffer + cv2.findHomography
│   ├── main.py              # FastAPI endpoints & WebSocket stream + static mount
│   ├── requirements.txt     # Python backend dependencies
│   ├── yolo11n.pt           # Pre-trained Ultralytics YOLO model weights
│   ├── samples/             # Bundled parking video sample (1280x720)
│   └── uploads/             # User-uploaded videos
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   │   ├── CalibrateCanvas.tsx  # Step 1: Interactive HTML5 Canvas calibration
│   │   │   ├── Header.tsx           # Navigation bar & status indicator
│   │   │   ├── KPICards.tsx         # Real-time metrics (Total, Vacant, Occupied, %)
│   │   │   ├── SlotTable.tsx        # Live telemetry data matrix
│   │   │   ├── TopViewMap.tsx       # Step 2: 2D Top-View SVG Road Map (600x800)
│   │   │   └── VideoPlayer.tsx      # Step 2: Live WebSocket video player
│   │   ├── types.ts                 # TypeScript data contracts
│   │   ├── App.tsx                  # Root state & WebSocket coordination
│   │   ├── main.jsx                 # React root mount
│   │   └── index.css                # Tailwind CSS v4 styling & dark theme
│   ├── dist/                        # Pre-built production frontend bundle
│   ├── vite.config.js               # Vite config with Tailwind & proxy
│   └── package.json
├── run_app.py               # 1-Click Python server launcher
├── run_backend.bat          # Windows batch script to start FastAPI backend
├── run_frontend.bat         # Windows batch script to start Vite dev server
└── README.md
```

---

## 🚀 Quick Start

### 1. Requirements
- Python 3.10+
- Node.js 18+ & npm

### 2. Backend Setup
```bash
cd backend
pip install -r requirements.txt
python -m uvicorn main:app --host 127.0.0.1 --port 8000 --reload
```

### 3. Frontend Setup (Development Mode)
```bash
cd frontend
npm install
npm run dev
```
Open [http://localhost:5173](http://localhost:5173) in your browser.

### 4. Running Unified Full-Stack Server
Since FastAPI automatically serves the built frontend:
```bash
python run_app.py
```
Open [http://127.0.0.1:8000](http://127.0.0.1:8000) directly in your browser!

---

## 🔌 API Specification

### `POST /api/upload`
Uploads a parking video (`.mp4`, `.avi`, `.mov`).
- **Response**:
  ```json
  {
    "video_id": "vid_abc123",
    "filename": "lot_camera.mp4",
    "width": 1280,
    "height": 720,
    "fps": 24.0,
    "first_frame": "data:image/jpeg;base64,..."
  }
  ```

### `GET /api/preset`
Retrieves pre-calibrated sample video, 4 outer lot corners, and 12 parking slots for instant demonstration.

### `WebSocket /ws/stream`
- **Client sends**:
  ```json
  {
    "video_id": "sample_default",
    "slots": [
      { "id": "A1", "name": "Bay A1", "points": [[30, 210], [130, 210], [130, 305], [30, 305]] }
    ],
    "lot_corners": [[20, 180], [1260, 180], [1260, 580], [20, 580]]
  }
  ```
- **Server streams (per frame)**:
  ```json
  {
    "frame": "data:image/jpeg;base64,...",
    "telemetry": {
      "total": 12,
      "occupied": 6,
      "vacant": 6,
      "occupancy_rate": 50.0,
      "slot_statuses": [...],
      "top_view_slots": [...],
      "vehicle_positions": [...]
    },
    "frame_index": 42
  }
  ```
