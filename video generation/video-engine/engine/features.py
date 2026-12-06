"""Numerical features from real frames. OpenCV + NumPy only."""

from __future__ import annotations

import cv2
import numpy as np


def _round_list(values, places: int = 6) -> list[float]:
    return [round(float(v), places) for v in values]


def hsv_spatial_histogram(bgr) -> list[float]:
    """3x3 grid of HSV histograms, concatenated and L1-normalized."""
    hsv = cv2.cvtColor(bgr, cv2.COLOR_BGR2HSV)
    height, width = hsv.shape[:2]
    parts = []
    for gy in range(3):
        for gx in range(3):
            y0, y1 = int(gy * height / 3), int((gy + 1) * height / 3)
            x0, x1 = int(gx * width / 3), int((gx + 1) * width / 3)
            cell = hsv[y0:y1, x0:x1]
            if cell.size == 0:
                parts.append(np.zeros(8 + 8 + 4, dtype=np.float64))
                continue
            hist_h = cv2.calcHist([cell], [0], None, [8], [0, 180]).flatten()
            hist_s = cv2.calcHist([cell], [1], None, [8], [0, 256]).flatten()
            hist_v = cv2.calcHist([cell], [2], None, [4], [0, 256]).flatten()
            parts.append(np.concatenate([hist_h, hist_s, hist_v]).astype(np.float64))
    vector = np.concatenate(parts).astype(np.float64)
    total = float(vector.sum())
    if total > 0:
        vector /= total
    return _round_list(vector)


def dominant_colors(bgr, k: int = 3) -> list[str]:
    small = cv2.resize(bgr, (40, 40), interpolation=cv2.INTER_AREA)
    pixels = small.reshape(-1, 3).astype(np.int16)
    quant = np.clip(pixels // 16, 0, 15).astype(np.int16)
    keys = quant[:, 0] + quant[:, 1] * 16 + quant[:, 2] * 256
    values, counts = np.unique(keys, return_counts=True)
    order = np.argsort(-counts)
    colors = []
    for idx in order[:k]:
        key = int(values[idx])
        blue = (key % 16) * 16 + 8
        green = ((key // 16) % 16) * 16 + 8
        red = ((key // 256) % 16) * 16 + 8
        colors.append(f"#{red:02x}{green:02x}{blue:02x}")
    return colors or ["#000000"]


def tone_stats(bgr) -> dict[str, float]:
    hsv = cv2.cvtColor(bgr, cv2.COLOR_BGR2HSV)
    value = hsv[:, :, 2].astype(np.float32) / 255.0
    saturation = hsv[:, :, 1].astype(np.float32) / 255.0
    brightness = float(value.mean())
    sat = float(saturation.mean())
    contrast = float(np.clip(float(value.std()) / 0.40, 0.0, 1.0))
    blue = float(bgr[:, :, 0].mean())
    red = float(bgr[:, :, 2].mean())
    temperature = float(np.clip((red - blue) / (red + blue + 1e-6), -1.0, 1.0))
    return {
        "brightness": round(brightness, 4),
        "saturation": round(sat, 4),
        "contrast": round(contrast, 4),
        "colorTemperature": round(temperature, 4),
    }


def edge_orientation_histogram(gray) -> list[float]:
    edges = cv2.Canny(gray, 80, 160)
    gx = cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3)
    angles = np.arctan2(gy, gx)
    mask = edges > 0
    hist = np.zeros(8, dtype=np.float64)
    if np.any(mask):
        undirected = np.mod(angles[mask], np.pi)
        bins = np.clip((undirected / np.pi * 8).astype(np.int32), 0, 7)
        for bin_index in bins:
            hist[int(bin_index)] += 1.0
    total = float(hist.sum())
    if total > 0:
        hist /= total
    return _round_list(hist)


def shapes_and_geometry(gray, edges) -> tuple[list[str], list[float]]:
    height, width = gray.shape[:2]
    min_len = max(12, int(0.12 * min(height, width)))
    try:
        lines = cv2.HoughLinesP(
            edges,
            1,
            np.pi / 180.0,
            threshold=35,
            minLineLength=min_len,
            maxLineGap=8,
        )
    except cv2.error:
        lines = None
    horizontal = vertical = diagonal = 0
    line_count = 0 if lines is None else int(len(lines))
    if lines is not None:
        for x1, y1, x2, y2 in lines[:, 0]:
            angle = abs(float(np.degrees(np.arctan2(y2 - y1, x2 - x1)))) % 180.0
            if angle < 20 or angle > 160:
                horizontal += 1
            elif 70 <= angle <= 110:
                vertical += 1
            else:
                diagonal += 1
    try:
        circles = cv2.HoughCircles(
            gray,
            cv2.HOUGH_GRADIENT,
            dp=1.2,
            minDist=max(8, min(height, width) // 6),
            param1=120,
            param2=28,
            minRadius=6,
            maxRadius=max(8, min(height, width) // 2),
        )
        circle_count = 0 if circles is None else int(circles.shape[1])
    except cv2.error:
        circle_count = 0
    tags = []
    if circle_count > 0:
        tags.append("circle")
    if line_count >= 3:
        tags.append("line")
    if horizontal >= 2 and vertical >= 2:
        tags.append("grid")
    if diagonal >= 3:
        tags.append("diagonal")
    if line_count < 2 and circle_count == 0:
        tags.append("organic")
    total_lines = max(line_count, 1)

    def norm(count: int, cap: float) -> float:
        return float(np.clip(count / cap, 0.0, 1.0))

    geometry = [
        norm(line_count, 12),
        norm(circle_count, 4),
        horizontal / total_lines,
        vertical / total_lines,
        diagonal / total_lines,
        1.0 if "grid" in tags else 0.0,
        1.0 if "organic" in tags else 0.0,
        1.0 if "circle" in tags else 0.0,
        1.0 if "diagonal" in tags else 0.0,
    ]
    return sorted(set(tags)), _round_list(geometry)


def symmetry_score(gray) -> float:
    flipped = cv2.flip(gray, 1)
    diff = np.abs(gray.astype(np.float32) - flipped.astype(np.float32))
    return round(float(np.clip(1.0 - float(diff.mean()) / 255.0, 0.0, 1.0)), 4)


def subject_position(gray) -> list[float]:
    lap = np.abs(cv2.Laplacian(gray, cv2.CV_32F))
    total = float(lap.sum())
    height, width = gray.shape[:2]
    if total < 1e-6:
        return [0.5, 0.5]
    ys = np.arange(height, dtype=np.float32)
    xs = np.arange(width, dtype=np.float32)
    cy = float((lap.sum(axis=1) * ys).sum() / total) / max(height - 1, 1)
    cx = float((lap.sum(axis=0) * xs).sum() / total) / max(width - 1, 1)
    return [round(float(np.clip(cx, 0.0, 1.0)), 4), round(float(np.clip(cy, 0.0, 1.0)), 4)]


def tone_tags(stats: dict) -> list[str]:
    tags = []
    if stats["brightness"] < 0.22:
        tags.append("dark")
    elif stats["brightness"] > 0.72:
        tags.append("bright")
    if stats["saturation"] < 0.12:
        tags.append("muted")
    elif stats["saturation"] > 0.45:
        tags.append("saturated")
    if stats["colorTemperature"] > 0.12:
        tags.append("warm")
    elif stats["colorTemperature"] < -0.12:
        tags.append("cool")
    return tags


def frame_features(bgr) -> dict:
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    edges = cv2.Canny(gray, 80, 160)
    stats = tone_stats(bgr)
    shapes, geometry = shapes_and_geometry(gray, edges)
    tags = sorted(set(shapes + tone_tags(stats)))
    return {
        "hsvHist": hsv_spatial_histogram(bgr),
        "dominantColors": dominant_colors(bgr),
        "brightness": stats["brightness"],
        "saturation": stats["saturation"],
        "contrast": stats["contrast"],
        "colorTemperature": stats["colorTemperature"],
        "edgeHist": edge_orientation_histogram(gray),
        "dominantShapes": shapes,
        "geometry": geometry,
        "symmetry": symmetry_score(gray),
        "subject": subject_position(gray),
        "tags": tags,
    }


def optical_flow_features(gray_a, gray_b) -> dict:
    size = (160, 160)
    prev = cv2.resize(gray_a, size, interpolation=cv2.INTER_AREA)
    nxt = cv2.resize(gray_b, size, interpolation=cv2.INTER_AREA)
    flow = cv2.calcOpticalFlowFarneback(prev, nxt, None, 0.5, 3, 15, 3, 5, 1.2, 0)
    fx = flow[..., 0]
    fy = flow[..., 1]
    mag = np.sqrt(fx * fx + fy * fy)
    mean_mag = float(mag.mean())
    mean_fx = float(fx.mean())
    mean_fy = float(fy.mean())
    div = float((np.gradient(fx, axis=1) + np.gradient(fy, axis=0)).mean())
    curl = float(np.abs(np.gradient(fy, axis=1) - np.gradient(fx, axis=0)).mean())
    mag_n = float(np.clip(mean_mag / 5.0, 0.0, 1.0))
    coherence = float(np.hypot(mean_fx, mean_fy) / (mean_mag + 1e-6))
    std_mag = float(mag.std())
    stability = float(np.clip(1.0 - (std_mag / (mean_mag + 1e-6)), 0.0, 1.0))
    stability = float(np.clip(0.5 * stability + 0.5 * min(coherence, 1.0), 0.0, 1.0))
    if mean_mag < 0.20:
        return {"direction": "static", "magnitude": round(mag_n, 4), "stability": round(max(stability, 0.75), 4)}
    radial = abs(div)
    translational = max(abs(mean_fx), abs(mean_fy))
    if curl > 0.45 and curl > radial and curl > translational * 0.8:
        label = "rotational"
    elif div > 0.18 and radial >= translational * 0.45:
        label = "forward"
    elif div < -0.18 and radial >= translational * 0.45:
        label = "backward"
    elif coherence < 0.30:
        label = "complex"
    elif abs(mean_fx) >= abs(mean_fy) * 1.25:
        label = "right" if mean_fx > 0 else "left"
    elif abs(mean_fy) >= abs(mean_fx) * 1.25:
        label = "down" if mean_fy > 0 else "up"
    else:
        label = "complex"
    return {"direction": label, "magnitude": round(mag_n, 4), "stability": round(stability, 4)}


def quality_features(entry_gray, exit_gray, motion: dict, duration: float, brightness: float) -> dict:
    sharp = 0.5 * (
        float(cv2.Laplacian(entry_gray, cv2.CV_64F).var()) + float(cv2.Laplacian(exit_gray, cv2.CV_64F).var())
    )
    sharpness = float(np.clip(sharp / 350.0, 0.0, 1.0))
    exposure = float(np.clip(1.0 - abs(brightness - 0.52) / 0.52, 0.0, 1.0))
    black = float(np.clip((0.10 - brightness) / 0.10, 0.0, 1.0)) if brightness < 0.10 else 0.0
    stability = float(motion["stability"])
    score = 0.42 * sharpness + 0.28 * exposure + 0.20 * stability + 0.10 * (1.0 - black)
    score = float(np.clip(score - 0.45 * black, 0.0, 1.0))
    return {
        "sharpness": round(sharpness, 4),
        "exposure": round(exposure, 4),
        "blackPenalty": round(black, 4),
        "motionStability": round(stability, 4),
        "usableDuration": round(float(duration), 4),
        "score": round(score, 4),
    }


def describe_segment(entry_bgr, exit_bgr, flow_bgr, duration: float) -> dict:
    entry = frame_features(entry_bgr)
    exit_features = frame_features(exit_bgr)
    entry_gray = cv2.cvtColor(entry_bgr, cv2.COLOR_BGR2GRAY)
    exit_gray = cv2.cvtColor(exit_bgr, cv2.COLOR_BGR2GRAY)
    if flow_bgr is None:
        motion = {"direction": "static", "magnitude": 0.0, "stability": 1.0}
    else:
        flow_gray = cv2.cvtColor(flow_bgr, cv2.COLOR_BGR2GRAY)
        motion = optical_flow_features(entry_gray, flow_gray)
    brightness = 0.5 * (entry["brightness"] + exit_features["brightness"])
    quality = quality_features(entry_gray, exit_gray, motion, duration, brightness)
    return {"entry": entry, "exit": exit_features, "motion": motion, "quality": quality}
