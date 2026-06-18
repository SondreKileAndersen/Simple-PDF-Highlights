applyHighlightSettings();
renderColorControls();
renderSettingsPanel();
initialiseLocalServerCheck();

dropZone.addEventListener("click", async () => {
  if (pdfDocument) return;
  await startOpenFiles();
});

if (uploadBtn) {
  uploadBtn.addEventListener("click", async (event) => {
    event.preventDefault();
    if (!confirmDiscardUnsavedChanges()) return;
    await startOpenFiles();
  });
}

async function startOpenFiles() {
  if (localServerAvailable) {
    await openViaLocalFileDialog();
  } else {
    fileInput.value = "";
    fileInput.click();
  }
}

fileInput.addEventListener("change", async (event) => {
  const file = event.target.files && event.target.files[0];
  if (file) await openPdfFromFile(file);
});

dropZone.addEventListener("dragover", (event) => {
  event.preventDefault();
  dropZone.classList.add("dragover");
});

dropZone.addEventListener("dragleave", () => dropZone.classList.remove("dragover"));

dropZone.addEventListener("drop", async (event) => {
  event.preventDefault();
  dropZone.classList.remove("dragover");
  const file = event.dataTransfer.files && event.dataTransfer.files[0];
  if (!file || !file.name.toLowerCase().endsWith(".pdf")) {
    showToast("Choose a PDF file.");
    return;
  }
  if (!confirmDiscardUnsavedChanges()) return;
  await openPdfFromFile(file);
});

viewer.addEventListener("click", (event) => {
  const link = event.target.closest && event.target.closest("a");
  if (link && viewer.contains(link)) {
    event.preventDefault();
    event.stopPropagation();
  }
}, true);

viewer.addEventListener("mousedown", (event) => {
  selectionStartPointer = null;
  lastSelectionTextPointer = null;
  if (!pdfDocument || event.button !== 0) return;
  if (event.target.closest && event.target.closest(".mark,.commentBubble")) return;
  const pageEl = event.target.closest && event.target.closest(".page");
  if (!pageEl || !viewer.contains(pageEl)) return;

  if (precisionMode.checked) {
    startAreaSelection(event, pageEl);
    return;
  }

  const textSpan = getSelectableTextSpanAtPoint(event.clientX, event.clientY);
  if (isSelectableTextSpan(textSpan)) {
    startCustomTextSelection(event, textSpan);
    return;
  }

  // In several PDFs/browser zoom levels the mouse event may land on the
  // page/text layer instead of the exact text span, even though the browser
  // still creates a valid text selection. Do not clear the selection here.
  // Capture and validate the real Selection object on mouseup instead.
  selectionStartPointer = {
    clientX: event.clientX,
    clientY: event.clientY,
    pageNumber: Number(pageEl.dataset.pageNumber || 0),
    startedOnText: false
  };
}, true);

precisionMode.addEventListener("change", () => {
  viewer.classList.toggle("precisionMode", precisionMode.checked);
  hidePopup({ keepSelection: false });
  clearSelection();

});

document.addEventListener("mouseup", (event) => {
  if (popup.contains(event.target)) return;
  if (deleteFloating.contains(event.target)) return;
  if (event.target.closest && event.target.closest(".mark,.commentBubble")) return;
  if (suppressNextSelectionCapture) {
    suppressNextSelectionCapture = false;
    return;
  }
  window.setTimeout(() => captureSelection(event), 45);
});

popup.addEventListener("mousedown", (event) => {
  if (event.target !== commentInput) event.preventDefault();
});

document.addEventListener("keydown", (event) => {
  const target = event.target;
  const editingText = target && target.closest && target.closest("textarea,input");

  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z" && !editingText) {
    event.preventDefault();
    undoLastAction();
    return;
  }

  if ((event.key === "Delete" || event.key === "Backspace") && activeDeleteAnnotationId && !editingText && popup.hidden) {
    event.preventDefault();
    deleteAnnotation(activeDeleteAnnotationId);
    return;
  }

  if (event.key === "Escape") {
    closeSettingsPanel();
    hidePopup({ keepSelection: false });
    hideDeleteButton();
    clearSelection();
  }
});

let outsideClosePointerStartedInside = false;

document.addEventListener("mousedown", (event) => {
  outsideClosePointerStartedInside = Boolean(
    (settingsPanel && settingsPanel.contains(event.target)) ||
    (settingsBtn && settingsBtn.contains(event.target)) ||
    popup.contains(event.target) ||
    deleteFloating.contains(event.target) ||
    (event.target.closest && event.target.closest(".mark,.commentBubble"))
  );
}, true);

document.addEventListener("click", (event) => {
  if (Date.now() < ignoreOutsidePopupClickUntil) return;
  if (outsideClosePointerStartedInside) {
    outsideClosePointerStartedInside = false;
    return;
  }
  if (settingsPanel && settingsPanel.contains(event.target)) return;
  if (settingsBtn && settingsBtn.contains(event.target)) return;
  if (popup.contains(event.target)) return;
  if (deleteFloating.contains(event.target)) return;
  if (event.target.closest && event.target.closest(".mark,.commentBubble")) return;
  closeSettingsPanel();
  hideDeleteButton();
  if (!popup.hidden) {
    hidePopup({ keepSelection: false });
    clearSelection();
  }
});

trashFloating.addEventListener("click", (event) => {
  event.preventDefault();
  event.stopPropagation();
  if (activeDeleteAnnotationId) deleteAnnotation(activeDeleteAnnotationId);
});

addCommentFloating.addEventListener("click", (event) => {
  event.preventDefault();
  event.stopPropagation();
  if (activeDeleteAnnotationId) openCommentPopupForAnnotation(activeDeleteAnnotationId, event.clientX, event.clientY);
});

saveCommentBtn.addEventListener("click", () => {
  saveCommentForExistingAnnotation();
});

commentInput.addEventListener("input", resizeCommentInput);

document.getElementById("cancelPopup").addEventListener("click", () => {
  hidePopup({ keepSelection: false });
  hideDeleteButton();
  clearSelection();
});

if (undoBtn) undoBtn.addEventListener("click", undoLastAction);

downloadBtn.addEventListener("click", saveAnnotatedPdf);

window.addEventListener("beforeunload", (event) => {
  if (!hasUnsavedChanges()) return;
  event.preventDefault();
  event.returnValue = "";
});

function syncSettingsAfterChange() {
  applyHighlightSettings();
  renderColorControls();
  renderSettingsPanel();
  requestAnimationFrame(positionSettingsConnector);
  redrawAllAnnotationLayers();
  updateButtons();
}

function syncColorPickerChange() {
  applyHighlightSettings();
  renderColorControls();
  redrawAllAnnotationLayers();
  updateButtons();
}

function markColorSettingsChanged(colorKey) {
  annotations.forEach((annotation) => {
    if (!colorKey || annotation.colorKey === colorKey) {
      setAnnotationColorSourceChanged(annotation);
    }
  });
}

function renderColorControls() {
  renderPopupColorButtons();
  renderFloatingColorButtons();
}

function resizeCommentInput() {
  const rootStyles = getComputedStyle(document.documentElement);
  const popupBaseWidth = parseCssPx(rootStyles.getPropertyValue("--highlight-popup-width"), 200);
  const popupMaxWidth = Math.min(
    parseCssPx(rootStyles.getPropertyValue("--highlight-popup-max-width"), 400),
    Math.max(160, window.innerWidth - 24)
  );
  const inputStyles = getComputedStyle(commentInput);
  const horizontalInputSpace =
    parseFloat(inputStyles.paddingLeft || "0") +
    parseFloat(inputStyles.paddingRight || "0") +
    parseFloat(inputStyles.borderLeftWidth || "0") +
    parseFloat(inputStyles.borderRightWidth || "0");
  const popupStyles = getComputedStyle(popup);
  const horizontalPopupSpace =
    parseFloat(popupStyles.paddingLeft || "0") +
    parseFloat(popupStyles.paddingRight || "0") +
    parseFloat(popupStyles.borderLeftWidth || "0") +
    parseFloat(popupStyles.borderRightWidth || "0");
  const longestLine = String(commentInput.value || commentInput.placeholder || "")
    .split(/\r?\n/)
    .reduce((longest, line) => line.length > longest.length ? line : longest, "");
  const measure = resizeCommentInput.measure || (resizeCommentInput.measure = document.createElement("canvas").getContext("2d"));
  measure.font = inputStyles.font;
  const textWidth = measure.measureText(longestLine || "Comment...").width;
  const targetWidth = clamp(
    Math.ceil(textWidth + horizontalInputSpace + horizontalPopupSpace + 8),
    popupBaseWidth,
    popupMaxWidth
  );

  popup.style.width = `${targetWidth}px`;
  keepPopupInsideViewport();
  commentInput.style.height = "38px";
  commentInput.style.height = `${Math.max(38, commentInput.scrollHeight)}px`;
}

function parseCssPx(value, fallback) {
  const number = parseFloat(value);
  return Number.isFinite(number) ? number : fallback;
}

function keepPopupInsideViewport() {
  if (popup.hidden) return;
  const margin = 12;
  const rect = popup.getBoundingClientRect();
  const left = Math.min(window.innerWidth - rect.width - margin, Math.max(margin, rect.left));
  popup.style.left = `${left}px`;
}

function renderPopupColorButtons() {
  document.querySelector(".colorGrid").innerHTML = "";
  getActiveColorKeys().forEach((colorKey) => {
    const button = document.createElement("button");
    button.className = "colorButton";
    button.dataset.color = colorKey;
    button.title = COLORS[colorKey].label;
    button.setAttribute("aria-label", COLORS[colorKey].label);
    button.style.background = getHighlightHex(colorKey);
    button.addEventListener("click", () => {
      lastSelectedColorKey = colorKey;
      addAnnotation(colorKey);
    });
    document.querySelector(".colorGrid").appendChild(button);
  });
}

function renderFloatingColorButtons() {
  document.querySelectorAll(".floatingColorButton").forEach((button) => button.remove());
  getActiveColorKeys().forEach((colorKey) => {
    const button = document.createElement("button");
    button.className = "floatingColorButton";
    button.type = "button";
    button.dataset.floatingColor = colorKey;
    button.title = `Change to ${COLORS[colorKey].label}`;
    button.setAttribute("aria-label", `Change to ${COLORS[colorKey].label}`);
    button.style.background = getHighlightHex(colorKey);
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      changeAnnotationColor(activeDeleteAnnotationId, colorKey);
    });
    deleteFloating.insertBefore(button, trashFloating);
  });
}

function openSettingsPanel() {
  settingsPanel.hidden = false;
  settingsBtn.setAttribute("aria-expanded", "true");
  requestAnimationFrame(positionSettingsConnector);
}

function closeSettingsPanel() {
  if (!settingsPanel || settingsPanel.hidden) return;
  settingsPanel.hidden = true;
  settingsBtn.setAttribute("aria-expanded", "false");
}

if (settingsBtn) {
  settingsBtn.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (settingsPanel.hidden) {
      openSettingsPanel();
    } else {
      closeSettingsPanel();
    }
  });
}

function renderSettingsPanel() {
  settingsRows.innerHTML = "";
  opacityLinkBtn.setAttribute("aria-pressed", String(highlightSettings.useGlobalOpacity));
  opacityLinkBtn.title = highlightSettings.useGlobalOpacity ? "Use separate opacity" : "Use global opacity";
  opacityLinkBtn.setAttribute("aria-label", opacityLinkBtn.title);
  opacityLinkBtn.querySelector("img").src = highlightSettings.useGlobalOpacity ? "Media/Chain_On.svg" : "Media/Chain_Off.svg";

  const activeColorKeys = getActiveColorKeys();
  const globalOpacityRowIndex = Math.max(0, Math.ceil(activeColorKeys.length / 2) - 1);
  activeColorKeys.forEach((colorKey, index) => {
    const row = document.createElement("div");
    row.className = "settingsColorRow";
    row.dataset.settingsColor = colorKey;

    const colorGroup = document.createElement("div");
    colorGroup.className = "settingsColorGroup";

    const deleteButton = document.createElement("button");
    deleteButton.className = "settingsDeleteColor";
    deleteButton.type = "button";
    deleteButton.title = "Delete color";
    deleteButton.setAttribute("aria-label", "Delete color");
    deleteButton.textContent = "-";
    deleteButton.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      requestDeleteColor(colorKey);
    });

    const colorInput = document.createElement("input");
    colorInput.className = "settingsColorInput";
    colorInput.type = "color";
    colorInput.value = getHighlightHex(colorKey);
    colorInput.setAttribute("aria-label", `${COLORS[colorKey].label} color`);
    colorInput.addEventListener("input", () => {
      highlightSettings.colors[colorKey].hex = colorInput.value;
      markColorSettingsChanged(colorKey);
      syncColorPickerChange();
    });

    colorGroup.appendChild(deleteButton);
    colorGroup.appendChild(colorInput);
    row.appendChild(colorGroup);

    const valueSlot = document.createElement("div");
    valueSlot.className = "settingsValueSlot";

    if (highlightSettings.useGlobalOpacity) {
      if (activeColorKeys.length > 1 && index === 0) {
        valueSlot.appendChild(createSettingsRowConnector("top"));
      }
      if (index === globalOpacityRowIndex) {
        valueSlot.appendChild(createGlobalOpacityInput());
      }
      if (activeColorKeys.length > 1 && index === activeColorKeys.length - 1) {
        valueSlot.appendChild(createSettingsRowConnector("bottom"));
      }
    } else {
      valueSlot.appendChild(createOpacityInput(colorKey, highlightSettings.colors[colorKey].opacity));
    }

    row.appendChild(valueSlot);
    settingsRows.appendChild(row);
  });
  requestAnimationFrame(positionSettingsConnector);
}

function positionSettingsConnector() {
  if (!settingsPanel || settingsPanel.hidden || !settingsConnector || !settingsConnectorTop || !settingsConnectorBottom) return;
  const rows = Array.from(settingsRows.querySelectorAll(".settingsColorRow"));
  if (rows.length < 2) {
    settingsConnector.hidden = true;
    return;
  }
  const panelRect = settingsPanel.getBoundingClientRect();
  const topRect = rows[0].getBoundingClientRect();
  const bottomRect = rows[rows.length - 1].getBoundingClientRect();
  const endpointOffset = 0;
  const topEndpoint = topRect.top + topRect.height / 2 - panelRect.top + endpointOffset;
  const bottomEndpoint = bottomRect.top + bottomRect.height / 2 - panelRect.top + endpointOffset;
  const colorSpanMiddle = topEndpoint + (bottomEndpoint - topEndpoint) / 2;
  const globalInput = settingsRows.querySelector(".settingsGlobalOpacityInput");
  if (globalInput) {
    globalInput.style.transform = "translateY(0)";
    const inputRect = globalInput.getBoundingClientRect();
    const inputMiddle = inputRect.top + inputRect.height / 2 - panelRect.top;
    globalInput.style.transform = `translateY(${colorSpanMiddle - inputMiddle}px)`;
  }
  opacityLinkBtn.style.top = `${colorSpanMiddle}px`;

  if (highlightSettings.useGlobalOpacity) {
    settingsConnector.hidden = true;
    positionLinkedRowConnectors();
    return;
  }

  settingsConnector.hidden = false;
  const connectorWidth = settingsConnector.offsetWidth || 30;
  const middleRect = highlightSettings.useGlobalOpacity && globalInput
    ? globalInput.getBoundingClientRect()
    : opacityLinkBtn.getBoundingClientRect();
  const middleTop = middleRect.top - panelRect.top;
  const middleBottom = middleRect.bottom - panelRect.top;
  const gapPadding = 8;
  const gapTop = middleTop - gapPadding;
  const gapBottom = middleBottom + gapPadding;
  const left = middleRect.left + middleRect.width / 2 - panelRect.left - connectorWidth;
  const topHeight = Math.max(0, gapTop - topEndpoint);
  const bottomHeight = Math.max(0, bottomEndpoint - gapBottom);

  settingsConnector.style.top = "0";
  settingsConnector.style.left = `${left}px`;
  settingsConnectorTop.style.top = `${topEndpoint}px`;
  settingsConnectorTop.style.height = `${topHeight}px`;
  settingsConnectorBottom.style.top = `${gapBottom}px`;
  settingsConnectorBottom.style.height = `${bottomHeight}px`;
}

function positionLinkedRowConnectors() {
  const topConnector = settingsRows.querySelector(".settingsRowConnector.top");
  const bottomConnector = settingsRows.querySelector(".settingsRowConnector.bottom");
  const globalInput = settingsRows.querySelector(".settingsGlobalOpacityInput");
  if (!topConnector || !bottomConnector || !globalInput) return;

  const topSlot = topConnector.closest(".settingsValueSlot");
  const bottomSlot = bottomConnector.closest(".settingsValueSlot");
  if (!topSlot || !bottomSlot) return;

  const globalRect = globalInput.getBoundingClientRect();
  const topSlotRect = topSlot.getBoundingClientRect();
  const bottomSlotRect = bottomSlot.getBoundingClientRect();
  const gapPadding = 8;
  const topStart = topSlotRect.height / 2;
  const bottomStart = bottomSlotRect.height / 2;
  const topHeight = Math.max(0, globalRect.top - gapPadding - (topSlotRect.top + topStart));
  const bottomHeight = Math.max(0, (bottomSlotRect.top + bottomStart) - (globalRect.bottom + gapPadding));

  topConnector.style.setProperty("--settings-connector-top-height", `${topHeight}px`);
  bottomConnector.style.setProperty("--settings-connector-bottom-height", `${bottomHeight}px`);
}

function createSettingsRowConnector(position) {
  const connector = document.createElement("div");
  connector.className = `settingsConnector settingsRowConnector ${position}`;
  connector.setAttribute("aria-hidden", "true");

  const part = document.createElement("span");
  part.className = `settingsConnectorPart ${position}`;
  connector.appendChild(part);
  return connector;
}

function createGlobalOpacityInput() {
  const input = document.createElement("input");
  input.className = "settingsOpacityInput settingsGlobalOpacityInput";
  input.type = "text";
  input.inputMode = "numeric";
  input.pattern = "[0-9]*";
  input.value = String(highlightSettings.globalOpacity);
  input.setAttribute("aria-label", "Global opacity");
  input.addEventListener("input", () => {
    const value = clampOpacityPercent(input.value);
    highlightSettings.globalOpacity = value;
    input.value = String(value);
    markColorSettingsChanged(null);
    syncSettingsAfterChange();
  });
  attachOpacityValueDrag(input, () => highlightSettings.globalOpacity, (value) => {
    highlightSettings.globalOpacity = value;
    markColorSettingsChanged(null);
    syncOpacityValueDragChange();
  });
  return input;
}

function createOpacityInput(colorKey, opacity) {
  const input = document.createElement("input");
  input.className = "settingsOpacityInput";
  input.type = "text";
  input.inputMode = "numeric";
  input.pattern = "[0-9]*";
  input.value = String(opacity);
  input.setAttribute("aria-label", `${COLORS[colorKey].label} opacity`);
  input.addEventListener("input", () => {
    const value = clampOpacityPercent(input.value);
    highlightSettings.colors[colorKey].opacity = value;
    input.value = String(value);
    markColorSettingsChanged(colorKey);
    syncSettingsAfterChange();
  });
  attachOpacityValueDrag(input, () => highlightSettings.colors[colorKey].opacity, (value) => {
    highlightSettings.colors[colorKey].opacity = value;
    markColorSettingsChanged(colorKey);
    syncOpacityValueDragChange();
  });
  return input;
}

function syncOpacityValueDragChange() {
  applyHighlightSettings();
  renderColorControls();
  requestAnimationFrame(positionSettingsConnector);
  redrawAllAnnotationLayers();
  updateButtons();
}

function attachOpacityValueDrag(input, getValue, setValue) {
  let dragState = null;

  input.addEventListener("mousedown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    dragState = {
      startX: event.clientX,
      startY: event.clientY,
      startValue: getValue(),
      dragging: false
    };

    const onMove = (moveEvent) => {
      if (!dragState) return;
      const deltaX = moveEvent.clientX - dragState.startX;
      const deltaY = dragState.startY - moveEvent.clientY;
      const delta = deltaX + deltaY;
      if (!dragState.dragging && Math.abs(delta) < 4) return;

      if (!dragState.dragging) {
        input.blur();
        input.classList.add("isDraggingValue");
      }
      dragState.dragging = true;
      moveEvent.preventDefault();
      const value = clampOpacityPercent(dragState.startValue + Math.round(delta / 4));
      input.value = String(value);
      setValue(value);
    };

    const onUp = (upEvent) => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
      if (!dragState) return;

      if (dragState.dragging) {
        upEvent.preventDefault();
        input.blur();
      } else {
        input.focus();
        input.select();
      }
      input.classList.remove("isDraggingValue");
      dragState = null;
    };

    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  });
}

function addSettingsColor() {
  const colorKey = `custom${highlightSettings.nextColorIndex}`;
  highlightSettings.nextColorIndex += 1;
  const hex = getMostDifferentColorHex();
  COLORS[colorKey] = {
    label: `Color ${highlightSettings.nextColorIndex + 2}`,
    css: colorKey,
    hex,
    rgb: hexToRgbUnit(hex),
    solid: hexToRgbString(hex)
  };
  highlightSettings.colors[colorKey] = { hex, opacity: highlightSettings.globalOpacity };
  highlightSettings.colorOrder.push(colorKey);
  syncSettingsAfterChange();
}

function requestDeleteColor(colorKey) {
  if (getActiveColorKeys().length <= 1) {
    showToast("At least one color is required.");
    return;
  }
  const affected = annotations.filter((annotation) => annotation.colorKey === colorKey);
  if (!affected.length) {
    deleteColorOnly(colorKey);
    return;
  }
  pendingDeleteColorKey = colorKey;
  pendingReassignColorKey = getActiveColorKeys().find((key) => key !== colorKey) || null;
  renderDeleteColorDialog();
  colorDeleteDialog.hidden = false;
}

function renderDeleteColorDialog() {
  reassignColorChoices.innerHTML = "";
  getActiveColorKeys().filter((colorKey) => colorKey !== pendingDeleteColorKey).forEach((colorKey) => {
    const button = document.createElement("button");
    button.className = "reassignColorChoice";
    button.type = "button";
    button.style.background = getHighlightHex(colorKey);
    button.title = COLORS[colorKey].label;
    button.setAttribute("aria-label", COLORS[colorKey].label);
    button.setAttribute("aria-selected", String(colorKey === pendingReassignColorKey));
    button.addEventListener("click", () => {
      pendingReassignColorKey = colorKey;
      renderDeleteColorDialog();
    });
    reassignColorChoices.appendChild(button);
  });
}

function closeDeleteColorDialog() {
  colorDeleteDialog.hidden = true;
  pendingDeleteColorKey = null;
  pendingReassignColorKey = null;
}

function deleteColorOnly(colorKey) {
  delete highlightSettings.colors[colorKey];
  delete COLORS[colorKey];
  highlightSettings.colorOrder = highlightSettings.colorOrder.filter((key) => key !== colorKey);
  if (lastSelectedColorKey === colorKey) lastSelectedColorKey = getActiveColorKeys()[0] || "yellow";
  syncSettingsAfterChange();
}

function deleteColorAndHighlights(colorKey) {
  annotations = annotations.filter((annotation, index) => {
    if (annotation.colorKey !== colorKey) return true;
    if (annotation.source === "existing" && annotation.existingRef) {
      deletedExistingAnnotationRefs.add(normalizePdfAnnotationRefId(annotation.existingRef));
    }
    return false;
  });
  deleteColorOnly(colorKey);
  showToast("Color and highlights deleted.");
}

function reassignColorAndDelete(oldColorKey, newColorKey) {
  if (!newColorKey || !COLORS[newColorKey]) return;
  annotations.forEach((annotation) => {
    if (annotation.colorKey !== oldColorKey) return;
    annotation.colorKey = newColorKey;
    setAnnotationColorSourceChanged(annotation);
  });
  deleteColorOnly(oldColorKey);
  showToast("Highlights reassigned.");
}

if (addColorBtn) addColorBtn.addEventListener("click", addSettingsColor);

if (opacityLinkBtn) {
  opacityLinkBtn.addEventListener("click", () => {
    highlightSettings.useGlobalOpacity = !highlightSettings.useGlobalOpacity;
    markColorSettingsChanged(null);
    syncSettingsAfterChange();
  });
}

if (deleteColorAndHighlightsBtn) {
  deleteColorAndHighlightsBtn.addEventListener("click", () => {
    if (!pendingDeleteColorKey) return;
    const colorKey = pendingDeleteColorKey;
    closeDeleteColorDialog();
    deleteColorAndHighlights(colorKey);
  });
}

if (reassignColorBtn) {
  reassignColorBtn.addEventListener("click", () => {
    if (!pendingDeleteColorKey || !pendingReassignColorKey) return;
    const oldColorKey = pendingDeleteColorKey;
    const newColorKey = pendingReassignColorKey;
    closeDeleteColorDialog();
    reassignColorAndDelete(oldColorKey, newColorKey);
  });
}

if (cancelDeleteColorBtn) cancelDeleteColorBtn.addEventListener("click", closeDeleteColorDialog);

let zoomRenderTimer = null;
function queueZoomRender() {
  currentScale = Number(zoomSlider.value) / 100;
  zoomValue.textContent = `${zoomSlider.value}%`;
  updateButtons();
  if (!pdfDocument) return;
  clearTimeout(zoomRenderTimer);
  zoomRenderTimer = setTimeout(async () => {
    const anchor = captureScrollAnchor();
    await renderAllPages({ anchor });
  }, 140);
}

function changeZoom(delta) {
  const minZoom = Number(zoomSlider.min);
  const maxZoom = Number(zoomSlider.max);
  const step = Number(zoomSlider.step) || 5;
  const nextZoom = clamp(Number(zoomSlider.value) + (delta * step), minZoom, maxZoom);
  if (nextZoom === Number(zoomSlider.value)) return;
  zoomSlider.value = String(nextZoom);
  queueZoomRender();
}

zoomSlider.addEventListener("input", queueZoomRender);

zoomInBtn.addEventListener("click", () => {
  changeZoom(1);
});

zoomOutBtn.addEventListener("click", () => {
  changeZoom(-1);
});
