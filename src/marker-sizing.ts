// SPDX-License-Identifier: GPL-3.0-or-later
export const MIN_MARKER_SIZE = 8;
export const MAX_MARKER_SIZE = 20;

export function markerSize(iconSize: number, percent: number): number {
  if (!Number.isFinite(iconSize) || iconSize <= 0) return MIN_MARKER_SIZE;
  const safePercent = Number.isFinite(percent) ? percent : 20;
  return Math.max(MIN_MARKER_SIZE, Math.min(MAX_MARKER_SIZE, iconSize * safePercent / 100));
}

export type MarkerCorner = "top-left" | "top-right" | "bottom-left" | "bottom-right";

export function markerPosition(corner: MarkerCorner, width: number, height: number, size: number, inset: number): readonly [number, number] {
  return [corner.endsWith("right") ? width - size - inset : inset,
    corner.startsWith("bottom") ? height - size - inset : inset];
}

export function isMarkerCorner(value: string): value is MarkerCorner {
  return value === "top-left" || value === "top-right" || value === "bottom-left" || value === "bottom-right";
}
