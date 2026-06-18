function updateButtons() {
  const hasPdf = Boolean(pdfDocument);
  const zoomPercent = Math.round(currentScale * 100);
  const minZoom = Number(zoomSlider.min);
  const maxZoom = Number(zoomSlider.max);
  zoomSlider.disabled = !hasPdf;
  zoomSlider.value = String(zoomPercent);
  zoomValue.textContent = `${zoomPercent}%`;
  zoomInBtn.disabled = !hasPdf || zoomPercent >= maxZoom;
  zoomOutBtn.disabled = !hasPdf || zoomPercent <= minZoom;
  if (undoBtn) undoBtn.disabled = actionHistory.length === 0;
  downloadBtn.disabled = !hasPdf || !hasUnsavedChanges();
}

function hasUnsavedChanges() {
  return annotations.some((annotation) => annotation.source !== "existing") || deletedExistingAnnotationRefs.size > 0;
}

function confirmDiscardUnsavedChanges() {
  if (!hasUnsavedChanges()) return true;
  return window.confirm("You have unsaved changes. Open a new PDF without saving?");
}

function getActiveColorKeys() {
  return highlightSettings.colorOrder.filter((colorKey) => highlightSettings.colors[colorKey] && COLORS[colorKey]);
}

function getHighlightHex(colorKey) {
  const color = highlightSettings.colors[colorKey];
  if (color) return color.hex;
  const fallbackKey = getActiveColorKeys()[0];
  return fallbackKey && highlightSettings.colors[fallbackKey] ? highlightSettings.colors[fallbackKey].hex : "#ffe85c";
}

function getHighlightRgb(colorKey) {
  return hexToRgbUnit(getHighlightHex(colorKey));
}

function getHighlightOpacity(colorKey) {
  const value = highlightSettings.useGlobalOpacity
    ? highlightSettings.globalOpacity
    : (highlightSettings.colors[colorKey] && highlightSettings.colors[colorKey].opacity);
  return clampOpacityPercent(value) / 100;
}

function clampOpacityPercent(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 14;
  return clamp(Math.round(number), 1, 100);
}

function hexToRgbUnit(hex) {
  const clean = String(hex || "").replace("#", "");
  if (!/^[0-9a-f]{6}$/i.test(clean)) return [1, 0.91, 0.36];
  return [
    parseInt(clean.slice(0, 2), 16) / 255,
    parseInt(clean.slice(2, 4), 16) / 255,
    parseInt(clean.slice(4, 6), 16) / 255
  ];
}

function hexToRgbString(hex) {
  const rgb = hexToRgbUnit(hex).map((channel) => Math.round(channel * 255));
  return `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
}

function hexToRgbaString(hex, opacity) {
  const rgb = hexToRgbUnit(hex).map((channel) => Math.round(channel * 255));
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${opacity})`;
}

function applyHighlightSettings() {
  for (const colorKey of getActiveColorKeys()) {
    const hex = getHighlightHex(colorKey);
    const opacity = getHighlightOpacity(colorKey);
    document.documentElement.style.setProperty(`--${colorKey}`, hexToRgbaString(hex, opacity));
    document.documentElement.style.setProperty(`--${colorKey}-solid`, hexToRgbString(hex));
    COLORS[colorKey].rgb = getHighlightRgb(colorKey);
    COLORS[colorKey].solid = hexToRgbString(hex);
  }
}

function setAnnotationColorSourceChanged(annotation) {
  annotation.kind = annotation.kind || "highlight";
  if (annotation.source === "existing" && annotation.existingRef) {
    deletedExistingAnnotationRefs.add(normalizePdfAnnotationRefId(annotation.existingRef));
    annotation.source = "new";
  }
}

function getMostDifferentColorHex() {
  const existing = getActiveColorKeys().map((colorKey) => getHighlightRgb(colorKey));
  let bestHex = "#7bc8f6";
  let bestDistance = -1;
  for (let hue = 0; hue < 360; hue += 6) {
    const candidate = hslToRgbUnit(hue, 0.82, 0.68);
    const nearestDistance = existing.length
      ? Math.min(...existing.map((rgb) => colorDistance(candidate, rgb)))
      : Number.POSITIVE_INFINITY;
    if (nearestDistance > bestDistance) {
      bestDistance = nearestDistance;
      bestHex = rgbUnitToHex(candidate);
    }
  }
  return bestHex;
}

function colorDistance(a, b) {
  return a.reduce((sum, channel, index) => sum + Math.pow(channel - b[index], 2), 0);
}

function hslToRgbUnit(h, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs((h / 60) % 2 - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [r + m, g + m, b + m];
}

function rgbUnitToHex(rgb) {
  return `#${rgb.map((channel) => {
    const value = clamp(Math.round(channel * 255), 0, 255);
    return value.toString(16).padStart(2, "0");
  }).join("")}`;
}

function clearSelection() {
  const selection = window.getSelection();
  if (selection) selection.removeAllRanges();
}

function median(values) {
  const sorted = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (!sorted.length) return 0;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

let toastTimer = null;
function showToast(message) {
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 4500);
}
