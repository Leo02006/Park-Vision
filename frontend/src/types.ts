export interface Point {
  x: number;
  y: number;
}

export interface ParkingSlot {
  id: string;
  name: string;
  points: [number, number][]; // 4 points: [[x1, y1], [x2, y2], [x3, y3], [x4, y4]]
  status?: 'vacant' | 'occupied';
}

export interface DetectedVehicle {
  type: string;
  confidence: number;
  bbox: [number, number, number, number];
  ground_point: [number, number];
  top_point: [number, number];
  is_moving?: boolean;
}

export interface SlotStatus {
  id: string;
  name: string;
  status: 'vacant' | 'occupied';
  is_manually_set?: boolean;
  iou: number;
  coverage: number;
  vehicle_type?: string | null;
  confidence?: number;
}

export interface TopViewSlot {
  id: string;
  name: string;
  status: 'vacant' | 'occupied';
  is_manually_set?: boolean;
  points: [number, number][];
}

export interface TelemetryData {
  total: number;
  occupied: number;
  vacant: number;
  occupancy_rate: number;
  slot_statuses: SlotStatus[];
  top_view_slots: TopViewSlot[];
  vehicle_positions: DetectedVehicle[];
  map_dimensions: {
    width: number;
    height: number;
  };
}

export interface UploadResponse {
  video_id: string;
  filename: string;
  width: number;
  height: number;
  fps: number;
  first_frame: string;
}

export interface PresetResponse extends UploadResponse {
  lot_corners: [number, number][];
  slots: ParkingSlot[];
}
