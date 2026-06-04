function captureSelection(event) {
  if (!pdfDocument || (precisionMode && precisionMode.checked)) return;

  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
    selectionStartPointer = null;
    return;
  }

  const range = selection.getRangeAt(0);
  if (!viewer.contains(range.commonAncestorContainer)) {
    selectionStartPointer = null;
    return;
  }

  const selectedText = selection.toString().replace(/\s+/g, " ").trim();
  if (!selectedText) {
    selectionStartPointer = null;
    return;
  }

  const rawClientRects = Array.from(range.getClientRects())
    .filter((rect) => rect.width > 1.5 && rect.height > 1.5);
  if (!rawClientRects.length) {
    selectionStartPointer = null;
    return;
  }

  // v13-v16 were too strict here. They rejected valid selections when
  // PDF.js/browser mouse events landed on the page/text layer rather than
  // the exact text span. This version goes back to the v10 principle:
  // trust the browser Selection first, then apply only light sanity checks.
  let startPointer = selectionStartPointer;
  const selectionPageEl = findPageElementFromSelection(selection) || findPageElementFromEventOrSelection(event, selection);
  const pageNumberFromSelection = selectionPageEl ? Number(selectionPageEl.dataset.pageNumber || 0) : 0;
  if ((!startPointer || !startPointer.pageNumber) && pageNumberFromSelection) {
    const firstRect = rawClientRects[0];
    startPointer = {
      clientX: firstRect.left,
      clientY: firstRect.top + firstRect.height / 2,
      pageNumber: pageNumberFromSelection,
      inferredFromSelection: true
    };
  }

  const lastRawRect = rawClientRects[rawClientRects.length - 1];
  const eventPageEl = event && event.target && event.target.closest ? event.target.closest(".page") : null;
  const endPageEl = eventPageEl || selectionPageEl || null;
  const endPointer = {
    clientX: event && Number.isFinite(event.clientX) ? event.clientX : lastRawRect.right,
    clientY: event && Number.isFinite(event.clientY) ? event.clientY : lastRawRect.bottom,
    pageNumber: endPageEl ? Number(endPageEl.dataset.pageNumber || 0) : (startPointer ? startPointer.pageNumber : pageNumberFromSelection)
  };

  const clientRects = refineClientRects(rawClientRects, startPointer, endPointer);
  selectionStartPointer = null;
  if (!clientRects.length) return;

  const pages = [];
  for (const [pageNumber, state] of pageStates.entries()) {
    const pageBox = state.pageEl.getBoundingClientRect();
    const viewRects = [];

    for (const rect of clientRects) {
      const left = Math.max(rect.left, pageBox.left);
      const right = Math.min(rect.right, pageBox.right);
      const top = Math.max(rect.top, pageBox.top);
      const bottom = Math.min(rect.bottom, pageBox.bottom);
      if (right - left < 2 || bottom - top < 2) continue;

      viewRects.push({
        x1: clamp(left - pageBox.left, 0, state.viewport.width),
        y1: clamp(top - pageBox.top, 0, state.viewport.height),
        x2: clamp(right - pageBox.left, 0, state.viewport.width),
        y2: clamp(bottom - pageBox.top, 0, state.viewport.height)
      });
    }

    const mergedViewRects = mergeViewportRectsByLine(dedupeViewportRects(viewRects));
    const rects = [];
    for (const viewRect of mergedViewRects) {
      const p1 = state.viewport.convertToPdfPoint(viewRect.x1, viewRect.y1);
      const p2 = state.viewport.convertToPdfPoint(viewRect.x2, viewRect.y2);
      rects.push({
        x: Math.min(p1[0], p2[0]),
        y: Math.min(p1[1], p2[1]),
        width: Math.abs(p2[0] - p1[0]),
        height: Math.abs(p2[1] - p1[1])
      });
    }

    if (rects.length) pages.push({ pageNumber, rects });
  }

  if (!pages.length) return;

  const rectCount = pages.reduce((sum, page) => sum + page.rects.length, 0);
  if (selectedText.length > 10000 || rectCount > 80 || pages.length > 2) {
    // Keep this deliberately mild. It catches obvious accidental selections
    // without blocking ordinary text marking, which was the v16 problem.
    clearSelection();
    return;
  }

  pendingSelection = {
    text: selectedText,
    pages
  };
  commentInput.value = "";
  redrawAllAnnotationLayers();
  drawSelectionPreview(pages);

  const popupX = event && Number.isFinite(event.clientX) ? event.clientX : lastRawRect.right;
  const popupY = event && Number.isFinite(event.clientY) ? event.clientY : lastRawRect.bottom;
  showPopup(popupX, popupY);
}

function findPageElementFromEventOrSelection(event, selection) {
  if (event && event.target && event.target.closest) {
    const eventPage = event.target.closest(".page");
    if (eventPage && viewer.contains(eventPage)) return eventPage;
  }

  const nodes = [selection.anchorNode, selection.focusNode];
  for (const node of nodes) {
    if (!node) continue;
    const element = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    if (!element || !element.closest) continue;
    const page = element.closest(".page");
    if (page && viewer.contains(page)) return page;
  }
  return null;
}

function findPageElementFromSelection(selection) {
  if (!selection) return null;
  const nodes = [selection.anchorNode, selection.focusNode];
  for (const node of nodes) {
    if (!node) continue;
    const element = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    if (!element || !element.closest) continue;
    const page = element.closest(".page");
    if (page && viewer.contains(page)) return page;
  }
  const range = selection.rangeCount ? selection.getRangeAt(0) : null;
  if (range) {
    const element = range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
      ? range.commonAncestorContainer
      : range.commonAncestorContainer.parentElement;
    const page = element && element.closest ? element.closest(".page") : null;
    if (page && viewer.contains(page)) return page;
  }
  return null;
}

function selectionRectsNearPointer(rects, pointer, maxDistance) {
  if (!pointer) return true;
  return rects.some((rect) => {
    const dx = Math.max(rect.left - pointer.clientX, 0, pointer.clientX - rect.right);
    const dy = Math.max(rect.top - pointer.clientY, 0, pointer.clientY - rect.bottom);
    return Math.hypot(dx, dy) <= maxDistance;
  });
}

function selectionLooksAccidental(pages, selectedText, startPointer, endPointer) {
  const pageGroup = pages[0];
  const state = pageStates.get(pageGroup.pageNumber);
  if (!state) return true;
  const rectCount = pageGroup.rects.length;
  const totalArea = pageGroup.rects.reduce((sum, rect) => sum + rect.width * rect.height, 0);
  const pageArea = Math.max(1, state.page.getWidth() * state.page.getHeight());
  const dragDistance = Math.hypot(endPointer.clientX - startPointer.clientX, endPointer.clientY - startPointer.clientY);
  if (rectCount > 20) return true;
  if (totalArea / pageArea > 0.28) return true;
  if (selectedText.length > 4500) return true;
  if (dragDistance < 2 && selectedText.length > 80) return true;
  return false;
}

function refineClientRects(rects, startPointer, endPointer) {
  let filtered = rects.filter((rect) => rect.width > 1.5 && rect.height > 1.5);
  if (!filtered.length) return [];

  const medianHeight = median(filtered.map((rect) => rect.height).filter((height) => height > 1));
  const saneMaxHeight = Math.max(8, medianHeight * 1.8);
  filtered = filtered.filter((rect) => rect.height <= saneMaxHeight);

  if (startPointer && endPointer && startPointer.pageNumber && startPointer.pageNumber === endPointer.pageNumber) {
    const minY = Math.min(startPointer.clientY, endPointer.clientY);
    const maxY = Math.max(startPointer.clientY, endPointer.clientY);
    const bandHeight = maxY - minY;
    const margin = Math.max(3, medianHeight * 0.35);
    const midY = (minY + maxY) / 2;

    if (bandHeight < medianHeight * 0.75) {
      filtered = filtered.filter((rect) => Math.abs(((rect.top + rect.bottom) / 2) - midY) <= medianHeight * 0.8);
    } else {
      filtered = filtered.filter((rect) => {
        const centerY = (rect.top + rect.bottom) / 2;
        return centerY >= minY - margin && centerY <= maxY + margin;
      });
    }
  }

  return filtered;
}

function dedupeViewportRects(viewRects) {
  const output = [];
  for (const rect of viewRects) {
    const normalized = {
      x1: Math.min(rect.x1, rect.x2),
      y1: Math.min(rect.y1, rect.y2),
      x2: Math.max(rect.x1, rect.x2),
      y2: Math.max(rect.y1, rect.y2)
    };
    if (normalized.x2 - normalized.x1 < 1.5 || normalized.y2 - normalized.y1 < 1.5) continue;
    const duplicate = output.some((item) => rectsNearlyEqual(item, normalized, 1.2) || rectContains(item, normalized, 0.92) || rectContains(normalized, item, 0.92));
    if (!duplicate) output.push(normalized);
  }
  return output;
}

function rectsNearlyEqual(a, b, tolerance) {
  return Math.abs(a.x1 - b.x1) <= tolerance &&
    Math.abs(a.y1 - b.y1) <= tolerance &&
    Math.abs(a.x2 - b.x2) <= tolerance &&
    Math.abs(a.y2 - b.y2) <= tolerance;
}

function rectContains(a, b, ratio) {
  const overlapX = Math.max(0, Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1));
  const overlapY = Math.max(0, Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1));
  const overlap = overlapX * overlapY;
  const areaB = Math.max(1, (b.x2 - b.x1) * (b.y2 - b.y1));
  return overlap / areaB >= ratio;
}

function mergeViewportRectsByLine(viewRects) {
  const rects = viewRects
    .map((rect) => ({
      x1: Math.min(rect.x1, rect.x2),
      y1: Math.min(rect.y1, rect.y2),
      x2: Math.max(rect.x1, rect.x2),
      y2: Math.max(rect.y1, rect.y2)
    }))
    .filter((rect) => rect.x2 - rect.x1 > 1.5 && rect.y2 - rect.y1 > 1.5);

  if (!rects.length) return [];

  const typicalHeight = median(rects.map((rect) => rect.y2 - rect.y1));
  const groups = [];

  rects.sort((a, b) => ((a.y1 + a.y2) / 2) - ((b.y1 + b.y2) / 2) || a.x1 - b.x1);
  for (const rect of rects) {
    const center = (rect.y1 + rect.y2) / 2;
    let group = groups.find((candidate) => Math.abs(candidate.center - center) <= Math.max(2, typicalHeight * 0.45));
    if (!group) {
      group = { center, items: [] };
      groups.push(group);
    }
    group.items.push(rect);
    group.center = group.items.reduce((sum, item) => sum + ((item.y1 + item.y2) / 2), 0) / group.items.length;
  }

  return groups.map((group) => {
    const items = group.items;
    const left = Math.min(...items.map((item) => item.x1));
    const right = Math.max(...items.map((item) => item.x2));
    const center = median(items.map((item) => (item.y1 + item.y2) / 2));
    const height = Math.min(Math.max(typicalHeight, median(items.map((item) => item.y2 - item.y1))), typicalHeight * 1.12);
    return {
      x1: left,
      y1: center - height / 2,
      x2: right,
      y2: center + height / 2
    };
  });
}

function drawSelectionPreview(pages) {
  for (const pageGroup of pages) {
    const state = pageStates.get(pageGroup.pageNumber);
    if (!state) continue;
    for (const rect of pageGroup.rects) {
      const viewRect = state.viewport.convertToViewportRectangle([
        rect.x,
        rect.y,
        rect.x + rect.width,
        rect.y + rect.height
      ]);
      const left = Math.min(viewRect[0], viewRect[2]);
      const top = Math.min(viewRect[1], viewRect[3]);
      const width = Math.abs(viewRect[2] - viewRect[0]);
      const height = Math.abs(viewRect[3] - viewRect[1]);
      const preview = document.createElement("div");
      preview.className = "selectionPreview";
      preview.dataset.preview = "true";
      preview.style.left = `${left}px`;
      preview.style.top = `${top}px`;
      preview.style.width = `${width}px`;
      preview.style.height = `${height}px`;
      state.annotationLayer.appendChild(preview);
    }
  }
}

function startAreaSelection(event, pageEl) {
  event.preventDefault();
  event.stopPropagation();
  hidePopup({ keepSelection: false });
  clearSelection();
  suppressNextSelectionCapture = true;

  const pageNumber = Number(pageEl.dataset.pageNumber || 0);
  const state = pageStates.get(pageNumber);
  if (!state) return;

  const start = clientPointToPagePoint(event.clientX, event.clientY, state);
  const box = document.createElement("div");
  box.className = "selectionBox";
  state.annotationLayer.appendChild(box);
  areaSelection = { pageNumber, state, startX: start.x, startY: start.y, box };

  const onMove = (moveEvent) => updateAreaSelection(moveEvent);
  const onUp = (upEvent) => {
    document.removeEventListener("mousemove", onMove, true);
    document.removeEventListener("mouseup", onUp, true);
    finishAreaSelection(upEvent);
  };
  document.addEventListener("mousemove", onMove, true);
  document.addEventListener("mouseup", onUp, true);
  updateAreaSelection(event);
}

function updateAreaSelection(event) {
  if (!areaSelection) return;
  event.preventDefault();
  const point = clientPointToPagePoint(event.clientX, event.clientY, areaSelection.state);
  const left = Math.min(areaSelection.startX, point.x);
  const top = Math.min(areaSelection.startY, point.y);
  const width = Math.abs(point.x - areaSelection.startX);
  const height = Math.abs(point.y - areaSelection.startY);
  areaSelection.box.style.left = `${left}px`;
  areaSelection.box.style.top = `${top}px`;
  areaSelection.box.style.width = `${width}px`;
  areaSelection.box.style.height = `${height}px`;
}

function finishAreaSelection(event) {
  if (!areaSelection) return;
  event.preventDefault();
  const selection = areaSelection;
  areaSelection = null;

  const point = clientPointToPagePoint(event.clientX, event.clientY, selection.state);
  const x1 = Math.min(selection.startX, point.x);
  const y1 = Math.min(selection.startY, point.y);
  const x2 = Math.max(selection.startX, point.x);
  const y2 = Math.max(selection.startY, point.y);
  selection.box.remove();

  if (x2 - x1 < 4 || y2 - y1 < 4) return;

  const p1 = selection.state.viewport.convertToPdfPoint(x1, y1);
  const p2 = selection.state.viewport.convertToPdfPoint(x2, y2);
  pendingSelection = {
    text: "",
    pages: [{
      pageNumber: selection.pageNumber,
      rects: [{
        x: Math.min(p1[0], p2[0]),
        y: Math.min(p1[1], p2[1]),
        width: Math.abs(p2[0] - p1[0]),
        height: Math.abs(p2[1] - p1[1])
      }]
    }]
  };
  commentInput.value = "";
  redrawAllAnnotationLayers();
  drawSelectionPreview(pendingSelection.pages);
  showPopup(event.clientX, event.clientY);
}

function clientPointToPagePoint(clientX, clientY, state) {
  const pageBox = state.pageEl.getBoundingClientRect();
  return {
    x: clamp(clientX - pageBox.left, 0, state.viewport.width),
    y: clamp(clientY - pageBox.top, 0, state.viewport.height)
  };
}

function captureScrollAnchor() {
  if (!pageStates.size) return null;
  const headerBottom = topBar.getBoundingClientRect().bottom;
  const viewportY = Math.min(window.innerHeight - 80, Math.max(headerBottom + 32, window.innerHeight * 0.45));
  const anchorY = window.scrollY + viewportY;
  let best = null;
  for (const [pageNumber, state] of pageStates.entries()) {
    const box = state.pageEl.getBoundingClientRect();
    const top = box.top + window.scrollY;
    const bottom = top + box.height;
    const intersects = anchorY >= top && anchorY <= bottom;
    const distance = intersects ? 0 : Math.min(Math.abs(anchorY - top), Math.abs(anchorY - bottom));
    if (!best || distance < best.distance) {
      best = {
        pageNumber,
        yRatio: clamp((anchorY - top) / Math.max(1, box.height), 0, 1),
        viewportY,
        distance
      };
    }
  }
  return best;
}

async function restoreScrollAnchor(anchor) {
  if (!anchor) return;
  const restore = () => {
    const state = pageStates.get(anchor.pageNumber);
    if (!state) return;
    const box = state.pageEl.getBoundingClientRect();
    const top = box.top + window.scrollY;
    const target = top + box.height * anchor.yRatio - anchor.viewportY;
    window.scrollTo({ top: Math.max(0, target), behavior: "auto" });
  };

  await new Promise((resolve) => requestAnimationFrame(resolve));
  restore();
  await new Promise((resolve) => requestAnimationFrame(resolve));
  restore();
  window.setTimeout(restore, 60);
  window.setTimeout(restore, 180);
}
