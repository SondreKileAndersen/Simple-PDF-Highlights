function updateButtons() {
  const hasPdf = Boolean(pdfDocument);
  zoomSlider.disabled = !hasPdf;
  zoomSlider.value = String(Math.round(currentScale * 100));
  zoomValue.textContent = `${Math.round(currentScale * 100)}%`;
  if (undoBtn) undoBtn.disabled = actionHistory.length === 0;
  downloadBtn.disabled = !hasPdf || !hasUnsavedChanges();
}

function hasUnsavedChanges() {
  return annotations.some((annotation) => annotation.source !== "existing") || deletedExistingAnnotationRefs.size > 0;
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
