function showPopup(clientX, clientY) {
  popup.hidden = false;
  resizeCommentInput();
  ignoreOutsidePopupClickUntil = Date.now() + 900;
  const margin = 12;
  const width = popup.offsetWidth;
  const height = popup.offsetHeight;
  const left = Math.min(window.innerWidth - width - margin, Math.max(margin, clientX + 10));
  const top = Math.min(window.innerHeight - height - margin, Math.max(margin, clientY + 10));
  popup.style.left = `${left}px`;
  popup.style.top = `${top}px`;
}

function hidePopup(options = {}) {
  popup.hidden = true;
  popup.classList.remove("commentOnly");
  saveCommentBtn.hidden = true;
  pendingExistingCommentAnnotationId = null;
  if (!options.keepSelection) {
    pendingSelection = null;
    redrawAllAnnotationLayers();
  }
}

function addAnnotation(colorKey) {
  if (!pendingSelection || !COLORS[colorKey]) return;
  lastSelectedColorKey = colorKey;
  const comment = commentInput.value.trim();
  const idRoot = String(Date.now()) + "-" + Math.random().toString(36).slice(2);
  const newAnnotations = [];

  pendingSelection.pages.forEach((pageGroup, index) => {
    newAnnotations.push({
      id: `${idRoot}-${index}`,
      pageNumber: pageGroup.pageNumber,
      rects: pageGroup.rects,
      colorKey,
      comment,
      text: pendingSelection.text || "",
      source: "new",
      kind: "highlight"
    });
  });

  annotations.push(...newAnnotations);
  actionHistory.push({ type: "add", ids: newAnnotations.map((item) => item.id) });
  pendingSelection = null;
  popup.hidden = true;
  popup.classList.remove("commentOnly");
  saveCommentBtn.hidden = true;
  hideDeleteButton();
  clearSelection();
  redrawAllAnnotationLayers();
  updateCommentList();
  updateButtons();
  showToast(comment ? "Highlight with comment added." : "Highlight added.");
}

function getLastSelectedColorKey() {
  if (lastSelectedColorKey && COLORS[lastSelectedColorKey] && highlightSettings.colors[lastSelectedColorKey]) {
    return lastSelectedColorKey;
  }
  const fallback = getActiveColorKeys()[0] || "yellow";
  lastSelectedColorKey = fallback;
  return fallback;
}

function finishPendingSelection(clientX, clientY) {
  if (instantMarkerToggle && instantMarkerToggle.checked) {
    commentInput.value = "";
    addAnnotation(getLastSelectedColorKey());
    return;
  }
  showPopup(clientX, clientY);
}

function openCommentPopupForAnnotation(annotationId, clientX, clientY) {
  const annotation = annotations.find((item) => item.id === annotationId);
  if (!annotation) return;
  pendingSelection = null;
  pendingExistingCommentAnnotationId = annotationId;
  commentInput.value = annotation.comment || "";
  resizeCommentInput();
  popup.classList.add("commentOnly");
  saveCommentBtn.hidden = false;
  hideDeleteButton({ keepTarget: true });
  showPopup(clientX, clientY);
  window.setTimeout(() => commentInput.focus(), 0);
}

function saveCommentForExistingAnnotation() {
  if (!pendingExistingCommentAnnotationId) return;
  const annotation = annotations.find((item) => item.id === pendingExistingCommentAnnotationId);
  if (!annotation) {
    hidePopup({ keepSelection: false });
    return;
  }
  const before = { ...annotation, rects: annotation.rects.map((rect) => ({ ...rect })) };
  const comment = commentInput.value.trim();
  annotation.comment = comment;
  annotation.kind = annotation.kind || "highlight";

  if (annotation.source === "existing" && annotation.existingRef) {
    deletedExistingAnnotationRefs.add(normalizePdfAnnotationRefId(annotation.existingRef));
    annotation.source = "new";
  }

  const after = { ...annotation, rects: annotation.rects.map((rect) => ({ ...rect })) };
  actionHistory.push({ type: "update", id: annotation.id, before, after });
  hidePopup({ keepSelection: false });
  clearSelection();
  redrawAllAnnotationLayers();
  updateCommentList();
  updateButtons();
  showToast(comment ? "Comment added." : "Comment cleared.");
}

function changeAnnotationColor(annotationId, colorKey) {
  if (!annotationId || !COLORS[colorKey]) return;
  const annotation = annotations.find((item) => item.id === annotationId);
  if (!annotation || annotation.colorKey === colorKey) return;

  const before = { ...annotation, rects: annotation.rects.map((rect) => ({ ...rect })) };
  lastSelectedColorKey = colorKey;
  annotation.colorKey = colorKey;
  setAnnotationColorSourceChanged(annotation);

  const after = { ...annotation, rects: annotation.rects.map((rect) => ({ ...rect })) };
  actionHistory.push({ type: "update", id: annotation.id, before, after });
  hideDeleteButton();
  redrawAllAnnotationLayers();
  updateCommentList();
  updateButtons();
  showToast("Color changed.");
}

function deleteAnnotation(annotationId, options = {}) {
  const index = annotations.findIndex((annotation) => annotation.id === annotationId);
  if (index === -1) return;
  const [removed] = annotations.splice(index, 1);
  if (removed.source === "existing" && removed.existingRef) {
    deletedExistingAnnotationRefs.add(normalizePdfAnnotationRefId(removed.existingRef));
  }
  if (!options.skipHistory) {
    actionHistory.push({ type: "delete", items: [{ annotation: removed, index }] });
  }
  hideDeleteButton();
  redrawAllAnnotationLayers();
  updateCommentList();
  updateButtons();
  showToast("Deleted.");
}

function undoLastAction() {
  if (!actionHistory.length) return;
  const action = actionHistory.pop();

  if (action.type === "add") {
    const ids = new Set(action.ids);
    annotations = annotations.filter((annotation) => !ids.has(annotation.id));
  } else if (action.type === "delete") {
    const items = [...action.items].sort((a, b) => a.index - b.index);
    for (const item of items) {
      annotations.splice(Math.min(item.index, annotations.length), 0, item.annotation);
      if (item.annotation.source === "existing" && item.annotation.existingRef) {
        deletedExistingAnnotationRefs.delete(normalizePdfAnnotationRefId(item.annotation.existingRef));
      }
    }
  } else if (action.type === "update") {
    const annotation = annotations.find((item) => item.id === action.id);
    if (annotation) {
      if (annotation.existingRef) deletedExistingAnnotationRefs.delete(normalizePdfAnnotationRefId(annotation.existingRef));
      Object.assign(annotation, action.before);
    }
  }

  hideDeleteButton();
  redrawAllAnnotationLayers();
  updateCommentList();
  updateButtons();
  showToast("Undid the last action.");
}

function showDeleteButton(annotationId, clientX, clientY) {
  activeDeleteAnnotationId = annotationId;
  document.querySelectorAll(".activeDeleteTarget").forEach((el) => el.classList.remove("activeDeleteTarget"));
  const escapedId = window.CSS && CSS.escape ? CSS.escape(annotationId) : annotationId.replace(/[^a-zA-Z0-9_-]/g, "\$&");
  document.querySelectorAll(`[data-annotation-id="${escapedId}"]`).forEach((el) => el.classList.add("activeDeleteTarget"));

  const annotation = annotations.find((item) => item.id === annotationId);
  const color = annotation && COLORS[annotation.colorKey] ? COLORS[annotation.colorKey].solid : "#f8fafc";
  addCommentFloating.style.backgroundColor = color;
  addCommentFloating.style.borderColor = color;

  deleteFloating.hidden = false;
  const margin = 8;
  const width = deleteFloating.offsetWidth || 84;
  const height = deleteFloating.offsetHeight || 42;
  const left = Math.min(window.innerWidth - width - margin, Math.max(margin, clientX + 8));
  const top = Math.min(window.innerHeight - height - margin, Math.max(margin, clientY - height - 8));
  deleteFloating.style.left = `${left}px`;
  deleteFloating.style.top = `${top}px`;
}

function hideDeleteButton(options = {}) {
  if (!options.keepTarget) activeDeleteAnnotationId = null;
  if (deleteFloating) deleteFloating.hidden = true;
  if (!options.keepTarget) {
    document.querySelectorAll(".activeDeleteTarget").forEach((el) => el.classList.remove("activeDeleteTarget"));
  }
}

function redrawAllAnnotationLayers() {
  for (const pageNumber of pageStates.keys()) redrawAnnotationLayer(pageNumber);
}

function redrawAnnotationLayer(pageNumber) {
  const state = pageStates.get(pageNumber);
  if (!state) return;
  state.annotationLayer.innerHTML = "";
  if (state.commentLayer) state.commentLayer.innerHTML = "";
  const pageAnnotations = annotations.filter((annotation) => annotation.pageNumber === pageNumber);
  const commentsToPlace = [];

  for (const annotation of pageAnnotations) {
    const firstRectPositions = [];
    for (const rect of annotation.rects) {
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
      firstRectPositions.push({ left, top, width, height });

      if (annotation.kind !== "comment") {
        const mark = document.createElement("div");
        mark.className = `mark ${COLORS[annotation.colorKey].css}`;
        mark.dataset.annotationId = annotation.id;
        mark.style.left = `${left}px`;
        mark.style.top = `${top}px`;
        mark.style.width = `${width}px`;
        mark.style.height = `${height}px`;
        mark.style.background = hexToRgbaString(getHighlightHex(annotation.colorKey), getHighlightOpacity(annotation.colorKey));
        mark.title = annotation.source === "existing" ? "Existing highlight. Click for actions." : "Click for actions";
        mark.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          hidePopup({ keepSelection: false });
          clearSelection();
          showDeleteButton(annotation.id, event.clientX, event.clientY);
        });
        state.annotationLayer.appendChild(mark);
      }
    }

    if (annotation.comment && firstRectPositions.length && state.commentLayer) {
      commentsToPlace.push({ annotation, top: firstRectPositions[0].top });
    }
  }

  if (state.commentLayer && commentsToPlace.length) {
    placePageComments(state, commentsToPlace);
  }
}

function placePageComments(state, commentsToPlace) {
  const sorted = commentsToPlace.sort((a, b) => a.top - b.top);
  let nextTop = 0;
  for (const item of sorted) {
    const { annotation } = item;
    const bubble = document.createElement("div");
    bubble.className = `commentBubble ${COLORS[annotation.colorKey].css}`;
    bubble.dataset.annotationId = annotation.id;
    bubble.textContent = annotation.comment;
    bubble.style.borderLeftColor = getHighlightHex(annotation.colorKey);
    bubble.title = "Click for actions";
    bubble.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      hidePopup({ keepSelection: false });
      clearSelection();
      showDeleteButton(annotation.id, event.clientX, event.clientY);
    });

    const top = Math.max(0, item.top, nextTop);
    bubble.style.top = `${top}px`;
    state.commentLayer.appendChild(bubble);
    const height = Math.min(180, Math.max(34, bubble.getBoundingClientRect().height || 34));
    nextTop = top + height + 8;
  }
}

function chooseCommentBubblePosition(state, rect, comment) {
  const width = Math.min(210, Math.max(115, Math.min(210, comment.length * 5.5 + 40)));
  const estimatedHeight = Math.min(130, Math.max(34, Math.ceil(comment.length / 28) * 18 + 16));
  const rightX = rect.left + rect.width + 8;
  let left = rightX;
  if (left + width > state.viewport.width - 8) {
    left = Math.max(8, rect.left - width - 8);
  }
  if (left < 8) left = Math.min(Math.max(8, rect.left), state.viewport.width - width - 8);
  let top = rect.top;
  if (top + estimatedHeight > state.viewport.height - 8) top = state.viewport.height - estimatedHeight - 8;
  top = Math.max(8, top);
  return { left, top, width };
}

function updateCommentList() {
  // No separate comment summary panel. Comments are shown beside their page.
}

function scrollToAnnotation(annotation) {
  const state = pageStates.get(annotation.pageNumber);
  if (!state) return;
  const first = annotation.rects[0];
  const viewRect = state.viewport.convertToViewportRectangle([
    first.x,
    first.y,
    first.x + first.width,
    first.y + first.height
  ]);
  const topInPage = Math.min(viewRect[1], viewRect[3]);
  const pageBox = state.pageEl.getBoundingClientRect();
  const target = pageBox.top + window.scrollY + topInPage - window.innerHeight * 0.35;
  window.scrollTo({ top: Math.max(0, target), behavior: "smooth" });
  showToast(annotation.comment || "Comment");
}
