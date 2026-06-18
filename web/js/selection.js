let lastSelectionTextPointer = null;
let customTextSelection = null;

function isSelectableTextSpan(span) {
  return Boolean(span && span.matches && span.matches(".textLayer > span") && span.textContent && span.textContent.trim());
}

function startCustomTextSelection(event, startSpan) {
  event.preventDefault();
  event.stopPropagation();
  hidePopup({ keepSelection: false });
  hideDeleteButton();
  clearSelection();
  suppressNextSelectionCapture = true;

  const pageEl = startSpan.closest(".page");
  const pageNumber = pageEl ? Number(pageEl.dataset.pageNumber || 0) : 0;
  const state = pageStates.get(pageNumber);
  if (!state) return;

  customTextSelection = {
    startSpan,
    endSpan: startSpan,
    startOffset: getTextSpanOffsetFromPoint(startSpan, event.clientX),
    endOffset: getTextSpanOffsetFromPoint(startSpan, event.clientX),
    state,
    pageNumber,
    lastClientX: event.clientX,
    lastClientY: event.clientY
  };

  updateCustomTextSelectionPreview();

  const onMove = (moveEvent) => {
    if (!customTextSelection) return;
    moveEvent.preventDefault();
    const span = getSelectableTextSpanAtPoint(moveEvent.clientX, moveEvent.clientY) ||
      getNearestSelectableTextSpan(moveEvent.clientX, moveEvent.clientY, pageEl);
    if (!span || span.closest(".page") !== pageEl) return;
    customTextSelection.endSpan = span;
    customTextSelection.endOffset = getTextSpanOffsetFromPoint(span, moveEvent.clientX);
    customTextSelection.lastClientX = moveEvent.clientX;
    customTextSelection.lastClientY = moveEvent.clientY;
    updateCustomTextSelectionPreview();
  };

  const onUp = (upEvent) => {
    document.removeEventListener("mousemove", onMove, true);
    document.removeEventListener("mouseup", onUp, true);
    finishCustomTextSelection(upEvent);
  };

  document.addEventListener("mousemove", onMove, true);
  document.addEventListener("mouseup", onUp, true);
}

function updateCustomTextSelectionPreview() {
  if (!customTextSelection) return;
  const pages = buildCustomTextSelectionPages(customTextSelection);
  pendingSelection = pages.length ? { text: buildCustomTextSelectionText(customTextSelection), pages } : null;
  redrawAllAnnotationLayers();
  if (pages.length) drawSelectionPreview(pages);
}

function finishCustomTextSelection(event) {
  if (!customTextSelection) return;
  event.preventDefault();
  event.stopPropagation();
  const selection = customTextSelection;
  const pages = buildCustomTextSelectionPages(selection);
  const text = buildCustomTextSelectionText(selection);
  customTextSelection = null;
  clearSelection();

  if (!pages.length || !text.trim()) {
    pendingSelection = null;
    redrawAllAnnotationLayers();
    return;
  }

  pendingSelection = { text, pages };
  commentInput.value = "";
  resizeCommentInput();
  redrawAllAnnotationLayers();
  drawSelectionPreview(pages);
  finishPendingSelection(selection.lastClientX || event.clientX, selection.lastClientY || event.clientY);
}

function getSelectableTextSpanAtPoint(clientX, clientY) {
  const element = document.elementFromPoint(clientX, clientY);
  const span = element && element.closest ? element.closest(".textLayer > span") : null;
  if (isSelectableTextSpan(span)) return span;

  for (const state of pageStates.values()) {
    const pageBox = state.pageEl.getBoundingClientRect();
    if (clientX < pageBox.left || clientX > pageBox.right || clientY < pageBox.top || clientY > pageBox.bottom) continue;
    const spans = Array.from(state.pageEl.querySelectorAll(".textLayer > span")).filter(isSelectableTextSpan);
    for (const candidate of spans) {
      const rect = candidate.getBoundingClientRect();
      if (clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom) {
        return candidate;
      }
    }
  }

  return null;
}

function getNearestSelectableTextSpan(clientX, clientY, pageEl) {
  const spans = Array.from(pageEl.querySelectorAll(".textLayer > span")).filter(isSelectableTextSpan);
  const heights = spans.map((span) => span.getBoundingClientRect().height).filter((height) => height > 0);
  const typicalHeight = heights.length ? median(heights) : 10;
  const sameLineTolerance = Math.max(2, typicalHeight * 0.18);

  let bestRight = null;
  for (const span of spans) {
    const rect = span.getBoundingClientRect();
    const centerY = (rect.top + rect.bottom) / 2;
    const isSameLine = clientY >= rect.top - sameLineTolerance && clientY <= rect.bottom + sameLineTolerance;
    if (!isSameLine || rect.right < clientX) continue;

    const rightDistance = Math.max(0, rect.left - clientX);
    if (rightDistance > Math.max(24, rect.width * 1.5)) continue;
    const score = rightDistance + Math.abs(centerY - clientY) * 0.35;
    if (!bestRight || score < bestRight.score) bestRight = { span, score };
  }
  if (bestRight) return bestRight.span;

  let bestVertical = null;
  for (const span of spans) {
    const rect = span.getBoundingClientRect();
    const centerY = (rect.top + rect.bottom) / 2;
    const dy = Math.abs(centerY - clientY);
    const dx = Math.max(rect.left - clientX, 0, clientX - rect.right);
    const score = dy + dx * 0.08;
    if (!bestVertical || score < bestVertical.score) bestVertical = { span, score };
  }
  return bestVertical ? bestVertical.span : null;
}

function getCustomSelectionSpans(selection) {
  const spans = Array.from(selection.state.pageEl.querySelectorAll(".textLayer > span")).filter(isSelectableTextSpan);
  const startIndex = spans.indexOf(selection.startSpan);
  const endIndex = spans.indexOf(selection.endSpan);
  if (startIndex < 0 || endIndex < 0) return [];
  const from = Math.min(startIndex, endIndex);
  const to = Math.max(startIndex, endIndex);
  return spans.slice(from, to + 1);
}

function buildCustomTextSelectionText(selection) {
  const spanRanges = getCustomSelectionSpanRanges(selection);
  return spanRanges
    .map((item) => (item.span.textContent || "").slice(item.from, item.to))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

function buildCustomTextSelectionPages(selection) {
  const spanRanges = getCustomSelectionSpanRanges(selection);
  if (!spanRanges.length) return [];

  const pageBox = selection.state.pageEl.getBoundingClientRect();
  const viewRects = [];
  for (const item of spanRanges) {
    const rect = getTextSpanRangeRect(item.span, item.from, item.to);
    if (!rect) continue;
    const left = Math.max(rect.left, pageBox.left);
    const right = Math.min(rect.right, pageBox.right);
    const top = Math.max(rect.top, pageBox.top);
    const bottom = Math.min(rect.bottom, pageBox.bottom);
    if (right - left < 1.5 || bottom - top < 1.5) continue;
    viewRects.push({
      x1: clamp(left - pageBox.left, 0, selection.state.viewport.width),
      y1: clamp(top - pageBox.top, 0, selection.state.viewport.height),
      x2: clamp(right - pageBox.left, 0, selection.state.viewport.width),
      y2: clamp(bottom - pageBox.top, 0, selection.state.viewport.height)
    });
  }

  const mergedViewRects = mergeViewportRectsByLine(dedupeViewportRects(viewRects));
  const rects = [];
  for (const viewRect of mergedViewRects) {
    const p1 = selection.state.viewport.convertToPdfPoint(viewRect.x1, viewRect.y1);
    const p2 = selection.state.viewport.convertToPdfPoint(viewRect.x2, viewRect.y2);
    rects.push({
      x: Math.min(p1[0], p2[0]),
      y: Math.min(p1[1], p2[1]),
      width: Math.abs(p2[0] - p1[0]),
      height: Math.abs(p2[1] - p1[1])
    });
  }

  return rects.length ? [{ pageNumber: selection.pageNumber, rects }] : [];
}

function getCustomSelectionSpanRanges(selection) {
  const spans = Array.from(selection.state.pageEl.querySelectorAll(".textLayer > span")).filter(isSelectableTextSpan);
  const startIndex = spans.indexOf(selection.startSpan);
  const endIndex = spans.indexOf(selection.endSpan);
  if (startIndex < 0 || endIndex < 0) return [];

  const forward = startIndex < endIndex || (startIndex === endIndex && selection.startOffset <= selection.endOffset);
  const fromIndex = Math.min(startIndex, endIndex);
  const toIndex = Math.max(startIndex, endIndex);
  const ranges = [];

  for (let index = fromIndex; index <= toIndex; index += 1) {
    const span = spans[index];
    const length = span.textContent.length;
    let from = 0;
    let to = length;

    if (startIndex === endIndex) {
      from = Math.min(selection.startOffset, selection.endOffset);
      to = Math.max(selection.startOffset, selection.endOffset);
    } else if (forward) {
      if (index === startIndex) from = selection.startOffset;
      if (index === endIndex) to = selection.endOffset;
    } else {
      if (index === endIndex) from = selection.endOffset;
      if (index === startIndex) to = selection.startOffset;
    }

    from = clamp(from, 0, length);
    to = clamp(to, 0, length);
    if (to > from && span.textContent.slice(from, to).trim()) ranges.push({ span, from, to });
  }

  return ranges;
}

function getTextSpanOffsetFromPoint(span, clientX) {
  const text = span.textContent || "";
  if (!text.length) return 0;

  const rect = span.getBoundingClientRect();
  const ratio = rect.width > 0 ? clamp((clientX - rect.left) / rect.width, 0, 1) : 0;
  const approximate = Math.round(ratio * text.length);
  if (typeof document.caretPositionFromPoint !== "function" && typeof document.caretRangeFromPoint !== "function") {
    return clamp(approximate, 0, text.length);
  }

  let caretNode = null;
  let caretOffset = null;
  if (typeof document.caretPositionFromPoint === "function") {
    const position = document.caretPositionFromPoint(clientX, rect.top + rect.height / 2);
    caretNode = position && position.offsetNode;
    caretOffset = position && position.offset;
  } else if (typeof document.caretRangeFromPoint === "function") {
    const range = document.caretRangeFromPoint(clientX, rect.top + rect.height / 2);
    caretNode = range && range.startContainer;
    caretOffset = range && range.startOffset;
  }

  if (caretNode && span.contains(caretNode) && Number.isFinite(caretOffset)) {
    return clamp(caretOffset, 0, text.length);
  }

  return clamp(approximate, 0, text.length);
}

function getTextSpanRangeRect(span, from, to) {
  const textNode = Array.from(span.childNodes).find((node) => node.nodeType === Node.TEXT_NODE);
  if (!textNode) return span.getBoundingClientRect();
  const length = textNode.textContent.length;
  const start = clamp(from, 0, length);
  const end = clamp(to, 0, length);
  if (end <= start) return null;

  const range = document.createRange();
  range.setStart(textNode, start);
  range.setEnd(textNode, end);
  const rects = Array.from(range.getClientRects()).filter((rect) => rect.width > 0.5 && rect.height > 0.5);
  range.detach();
  if (rects.length) {
    return rects.reduce((merged, rect) => ({
      left: Math.min(merged.left, rect.left),
      top: Math.min(merged.top, rect.top),
      right: Math.max(merged.right, rect.right),
      bottom: Math.max(merged.bottom, rect.bottom),
      width: Math.max(merged.right, rect.right) - Math.min(merged.left, rect.left),
      height: Math.max(merged.bottom, rect.bottom) - Math.min(merged.top, rect.top)
    }), rects[0]);
  }

  const spanRect = span.getBoundingClientRect();
  const charWidth = spanRect.width / Math.max(1, length);
  return {
    left: spanRect.left + charWidth * start,
    right: spanRect.left + charWidth * end,
    top: spanRect.top,
    bottom: spanRect.bottom,
    width: charWidth * (end - start),
    height: spanRect.height
  };
}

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

  let rawClientRects = Array.from(range.getClientRects())
    .filter((rect) => rect.width > 1.5 && rect.height > 1.5);
  rawClientRects = filterSelectionRectsToTextSpans(rawClientRects, range);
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
  const endPoint = getTextBackedSelectionEndpoint(event, rawClientRects);
  if (endPoint.outsideText) {
    rawClientRects = rawClientRects.filter((rect) => rectIsBeforeSelectionBoundary(rect, startPointer, endPoint));
    if (!rawClientRects.length) {
      selectionStartPointer = null;
      clearSelection();
      return;
    }
  }
  const endPointer = {
    clientX: endPoint.clientX,
    clientY: endPoint.clientY,
    pageNumber: endPageEl ? Number(endPageEl.dataset.pageNumber || 0) : (startPointer ? startPointer.pageNumber : pageNumberFromSelection)
  };

  const clientRects = refineClientRects(rawClientRects, startPointer, endPointer);
  selectionStartPointer = null;
  lastSelectionTextPointer = null;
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
  resizeCommentInput();
  redrawAllAnnotationLayers();
  drawSelectionPreview(pages);

  const popupX = event && Number.isFinite(event.clientX) ? event.clientX : lastRawRect.right;
  const popupY = event && Number.isFinite(event.clientY) ? event.clientY : lastRawRect.bottom;
  finishPendingSelection(popupX, popupY);
}

document.addEventListener("mousemove", (event) => {
  if (!selectionStartPointer || !pdfDocument || (precisionMode && precisionMode.checked)) return;
  const span = getHoveredTextSpan(event.clientX, event.clientY);
  if (!span) return;
  const page = span.closest(".page");
  lastSelectionTextPointer = {
    clientX: event.clientX,
    clientY: event.clientY,
    pageNumber: page ? Number(page.dataset.pageNumber || 0) : selectionStartPointer.pageNumber
  };
}, true);

function filterSelectionRectsToTextSpans(rects, range) {
  const selectedSpanRects = [];
  for (const state of pageStates.values()) {
    const spans = state.pageEl.querySelectorAll(".textLayer > span");
    for (const span of spans) {
      if (!span.textContent || !span.textContent.trim()) continue;
      try {
        if (!range.intersectsNode(span)) continue;
      } catch (_error) {
        continue;
      }
      const spanRect = span.getBoundingClientRect();
      if (spanRect.width > 0.5 && spanRect.height > 0.5) selectedSpanRects.push(spanRect);
    }
  }

  if (!selectedSpanRects.length) return [];

  return rects.filter((rect) => selectedSpanRects.some((spanRect) => rectOverlapsTextSpan(rect, spanRect)));
}

function getTextBackedSelectionEndpoint(event, rects) {
  const fallback = rects[rects.length - 1];
  const eventPoint = event && Number.isFinite(event.clientX) && Number.isFinite(event.clientY)
    ? { clientX: event.clientX, clientY: event.clientY }
    : null;
  if (!eventPoint) {
    return { clientX: fallback.right, clientY: fallback.bottom, outsideText: false };
  }

  const hoveredText = getHoveredTextSpan(eventPoint.clientX, eventPoint.clientY);
  if (hoveredText) return { ...eventPoint, outsideText: false };

  if (lastSelectionTextPointer) {
    return {
      clientX: lastSelectionTextPointer.clientX,
      clientY: lastSelectionTextPointer.clientY,
      outsideText: true
    };
  }

  const nearest = rects.reduce((best, rect) => {
    const dx = Math.max(rect.left - eventPoint.clientX, 0, eventPoint.clientX - rect.right);
    const dy = Math.max(rect.top - eventPoint.clientY, 0, eventPoint.clientY - rect.bottom);
    const distance = Math.hypot(dx, dy);
    return !best || distance < best.distance ? { rect, distance } : best;
  }, null);

  if (!nearest || nearest.distance > 8) {
    return { clientX: eventPoint.clientX, clientY: eventPoint.clientY, outsideText: true };
  }

  return {
    clientX: clamp(eventPoint.clientX, nearest.rect.left, nearest.rect.right),
    clientY: clamp(eventPoint.clientY, nearest.rect.top, nearest.rect.bottom),
    outsideText: true
  };
}

function getHoveredTextSpan(clientX, clientY) {
  return getSelectableTextSpanAtPoint(clientX, clientY);
}

function rectIsBeforeSelectionBoundary(rect, startPointer, boundary) {
  if (!startPointer || !Number.isFinite(startPointer.clientY)) return true;
  const rectCenterY = (rect.top + rect.bottom) / 2;
  const rectCenterX = (rect.left + rect.right) / 2;
  const movingDown = boundary.clientY >= startPointer.clientY;
  const movingRight = boundary.clientX >= startPointer.clientX;
  const lineTolerance = Math.max(3, rect.height * 0.6);

  if (movingDown) {
    if (rectCenterY > boundary.clientY + lineTolerance) return false;
    if (Math.abs(rectCenterY - boundary.clientY) <= lineTolerance && !movingRight && rectCenterX < boundary.clientX) return false;
    return true;
  }

  if (rectCenterY < boundary.clientY - lineTolerance) return false;
  if (Math.abs(rectCenterY - boundary.clientY) <= lineTolerance && movingRight && rectCenterX > boundary.clientX) return false;
  return true;
}

function rectOverlapsTextSpan(rect, spanRect) {
  const overlapX = Math.max(0, Math.min(rect.right, spanRect.right) - Math.max(rect.left, spanRect.left));
  const overlapY = Math.max(0, Math.min(rect.bottom, spanRect.bottom) - Math.max(rect.top, spanRect.top));
  if (overlapX <= 0 || overlapY <= 0) return false;
  const rectArea = Math.max(1, rect.width * rect.height);
  const spanArea = Math.max(1, spanRect.width * spanRect.height);
  const overlapArea = overlapX * overlapY;
  return overlapArea / Math.min(rectArea, spanArea) >= 0.2;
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
  resizeCommentInput();
  redrawAllAnnotationLayers();
  drawSelectionPreview(pendingSelection.pages);
  finishPendingSelection(event.clientX, event.clientY);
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
