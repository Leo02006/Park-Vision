import unittest

import cv2
import numpy as np
from shapely.geometry import Polygon, box

from backend.detector import build_slot_polygons, infer_parking_slot_grid, slot_has_vehicle


class InferParkingSlotGridTests(unittest.TestCase):
    def test_infers_one_vacant_bay_between_detected_cars(self):
        boxes = [
            [10, 20, 90, 60],
            [110, 20, 190, 60],
            [310, 20, 390, 60],
        ]

        rows = infer_parking_slot_grid(boxes, fw=500, fh=200)

        self.assertEqual(len(rows), 1)
        self.assertEqual(len(rows[0]), 4)
        vacant_center_x = (rows[0][2][0] + rows[0][2][2]) / 2
        self.assertAlmostEqual(vacant_center_x, 250, delta=10)

    def test_infers_vacant_bay_in_portrait_vehicle_column(self):
        boxes = [
            [20, 10, 100, 90],
            [20, 110, 100, 190],
            [20, 310, 100, 390],
        ]

        columns = infer_parking_slot_grid(boxes, fw=200, fh=500)

        self.assertEqual(len(columns), 1)
        self.assertEqual(len(columns[0]), 4)
        vacant_center_y = (columns[0][2][1] + columns[0][2][3]) / 2
        self.assertAlmostEqual(vacant_center_y, 250, delta=10)

    def test_keeps_separate_vehicle_rows_separate(self):
        boxes = [
            [10, 20, 90, 60],
            [110, 20, 190, 60],
            [210, 20, 290, 60],
            [10, 120, 90, 160],
            [110, 120, 190, 160],
            [210, 120, 290, 160],
        ]

        rows = infer_parking_slot_grid(boxes, fw=400, fh=200)

        self.assertEqual(len(rows), 2)
        self.assertTrue(all(len(row) == 3 for row in rows))

    def test_ignores_sparse_row_between_parking_rows(self):
        boxes = [
            [10, 20, 90, 60],
            [110, 20, 190, 60],
            [210, 20, 290, 60],
            [10, 80, 90, 120],
            [210, 80, 290, 120],
            [10, 140, 90, 180],
            [110, 140, 190, 180],
            [210, 140, 290, 180],
        ]

        rows = infer_parking_slot_grid(boxes, fw=400, fh=220)

        self.assertEqual(len(rows), 2)

    def test_builds_parallel_slanted_polygons_from_parking_lines(self):
        frame = np.zeros((240, 400, 3), dtype=np.uint8)
        for x in (100, 180, 260, 340):
            cv2.line(frame, (x, 165), (x + 55, 85), (255, 255, 255), 3)
        row = [[80, 90, 140, 160], [140, 90, 200, 160], [200, 90, 260, 160]]

        polygons = build_slot_polygons(frame, [row])[0]

        self.assertEqual(len(polygons), 3)
        self.assertTrue(all(len(polygon) == 4 for polygon in polygons))
        self.assertLess(polygons[0][3][0], polygons[0][0][0])
        self.assertEqual(polygons[0][1], polygons[1][0])
        self.assertEqual(polygons[0][2], polygons[1][3])

    def test_keeps_rectangular_slots_when_diagonal_evidence_is_weak(self):
        frame = np.zeros((300, 300, 3), dtype=np.uint8)
        for y in range(10, 301, 40):
            cv2.line(frame, (100, y), (180, y), (255, 255, 255), 2)
        cv2.line(frame, (100, 10), (100, 290), (255, 255, 255), 2)
        cv2.line(frame, (180, 10), (180, 290), (255, 255, 255), 2)
        for y in (20, 70, 120, 170, 220):
            cv2.line(frame, (78, y + 30), (90, y), (255, 255, 255), 2)
        row = [[100, y, 180, y + 40] for y in range(10, 250, 40)]

        polygons = build_slot_polygons(frame, [row], vertical_layout=True)[0]

        self.assertTrue(all(polygon[0][0] == polygon[3][0] for polygon in polygons))
        self.assertTrue(all(polygon[1][0] == polygon[2][0] for polygon in polygons))

    def test_raw_vehicle_overlap_handles_partial_slot_coverage(self):
        slot = Polygon([[0, 0], [100, 0], [100, 100], [0, 100]])
        raw_vehicle_box = box(60, 0, 110, 50)
        shrunken_vehicle_box = box(64, 5, 106, 45)

        self.assertTrue(slot_has_vehicle(slot, [raw_vehicle_box]))
        self.assertFalse(slot_has_vehicle(slot, [shrunken_vehicle_box]))


if __name__ == "__main__":
    unittest.main()
