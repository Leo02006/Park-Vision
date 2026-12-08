import cv2, numpy as np, os

img = cv2.imread('backend/uploads/new_video_frame0.jpg')
fh, fw = img.shape[:2]
gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)

from backend.detector import _find_vehicle_contours

cars = _find_vehicle_contours(gray, fh, fw)
print(f'Total car contours: {len(cars)}')

# Separate cars into individual rows using tight clustering
cars_sorted = sorted(cars, key=lambda b: b[1] + b[3]/2.0)
tight_gap = fh * 0.035 # ~38px at 1080p, ~25px at 720p

rows = []
for b in cars_sorted:
    cy = b[1] + b[3] / 2.0
    placed = False
    for r in rows:
        rcy = sum(x[1] + x[3]/2.0 for x in r) / len(r)
        if abs(rcy - cy) < tight_gap:
            r.append(b)
            placed = True
            break
    if not placed:
        rows.append([b])

valid_rows = [r for r in rows if len(r) >= 3]
print(f'Detected {len(valid_rows)} valid distinct car rows!')

viz = img.copy()
colors = [(0, 255, 0), (0, 200, 255), (255, 100, 0), (0, 255, 180), (255, 0, 255)]

alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
all_slots = []

for ri, r in enumerate(valid_rows):
    col = colors[ri % len(colors)]
    widths = [b[2] for b in r]
    heights = [b[3] for b in r]
    
    # Orientation check: are cars vertical (h > w) or horizontal (w > h)?
    med_w = np.median(widths)
    med_h = np.median(heights)
    is_vertical = med_h > med_w
    
    if is_vertical:
        slot_w = max(18, int(med_w * 1.08))
        slot_h = max(35, int(med_h * 1.08))
    else:
        slot_w = max(35, int(med_w * 1.08))
        slot_h = max(18, int(med_h * 1.08))
        
    y_centres = [b[1] + b[3]/2.0 for b in r]
    row_cy = int(np.median(y_centres))
    y_top = max(0, row_cy - slot_h // 2)
    y_bot = min(fh, y_top + slot_h)
    
    # X bounds
    x_lefts = sorted(b[0] for b in r)
    x_rights = sorted(b[0] + b[2] for b in r)
    x_min = int(np.percentile(x_lefts, 5))
    x_max = int(np.percentile(x_rights, 95))
    
    # Check if there's a big central gap (like the thoroughfare at x ~ 960)
    # Split row into left section and right section if a gap > 150px exists!
    xs_sorted = sorted(b[0] for b in r)
    sections = []
    curr_sec = [xs_sorted[0]]
    for x in xs_sorted[1:]:
        if x - curr_sec[-1] > (slot_w * 3): # big gap (e.g. driving road down the middle)
            sections.append((min(curr_sec), max(curr_sec)))
            curr_sec = [x]
        else:
            curr_sec.append(x)
    sections.append((min(curr_sec), max(curr_sec)))
    
    row_char = alphabet[ri % len(alphabet)]
    slot_num = 1
    for (sec_min, sec_max) in sections:
        sec_w = (sec_max - sec_min) + slot_w
        if sec_w < slot_w: continue
        n_slots = max(1, round(sec_w / slot_w))
        actual_w = sec_w / n_slots
        
        for si in range(n_slots):
            sx1 = round(sec_min + si * actual_w, 1)
            sx2 = round(sec_min + (si + 1) * actual_w, 1)
            pts = np.array([[sx1, y_top], [sx2, y_top], [sx2, y_bot], [sx1, y_bot]], dtype=np.int32)
            cv2.polylines(viz, [pts.reshape(-1, 1, 2)], True, col, 2)
            all_slots.append({'id': f'{row_char}{slot_num}', 'points': pts.tolist()})
            slot_num += 1

cv2.imwrite('backend/uploads/improved_detected_slots.jpg', viz)
print(f'Total accurate slots generated: {len(all_slots)}')
print('Saved backend/uploads/improved_detected_slots.jpg')

