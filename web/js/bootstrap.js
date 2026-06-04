initialiseLocalServerCheck();

dropZone.addEventListener("click", async () => {
  if (pdfDocument) return;
  await startOpenFiles();
});

openPdfBtn.addEventListener("click", async () => {
  await startOpenFiles();
});

async function startOpenFiles() {
  if (localServerAvailable) {
    await openViaLocalFileDialog();
  } else {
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
  if (!pdfDocument || event.button !== 0) return;
  if (event.target.closest && event.target.closest(".mark,.commentBubble")) return;
  const pageEl = event.target.closest && event.target.closest(".page");
  if (!pageEl || !viewer.contains(pageEl)) return;

  if (precisionMode.checked) {
    startAreaSelection(event, pageEl);
    return;
  }

  const startedInTextLayer = Boolean(event.target.closest && event.target.closest(".textLayer"));
  const textSpan = event.target.closest && event.target.closest(".textLayer > span");

  // In several PDFs/browser zoom levels the mouse event may land on the
  // page/text layer instead of the exact text span, even though the browser
  // still creates a valid text selection. Do not clear the selection here.
  // Capture and validate the real Selection object on mouseup instead.
  selectionStartPointer = {
    clientX: event.clientX,
    clientY: event.clientY,
    pageNumber: Number(pageEl.dataset.pageNumber || 0),
    startedOnText: Boolean(textSpan || startedInTextLayer)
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
    hidePopup({ keepSelection: false });
    hideDeleteButton();
    clearSelection();
  }
});

document.addEventListener("click", (event) => {
  if (Date.now() < ignoreOutsidePopupClickUntil) return;
  if (popup.contains(event.target)) return;
  if (deleteFloating.contains(event.target)) return;
  if (event.target.closest && event.target.closest(".mark,.commentBubble")) return;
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

document.querySelectorAll(".floatingColorButton").forEach((button) => {
  button.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    changeAnnotationColor(activeDeleteAnnotationId, button.dataset.floatingColor);
  });
});

document.querySelectorAll(".colorButton").forEach((button) => {
  button.addEventListener("click", () => addAnnotation(button.dataset.color));
});

saveCommentBtn.addEventListener("click", () => {
  saveCommentForExistingAnnotation();
});

document.getElementById("cancelPopup").addEventListener("click", () => {
  hidePopup({ keepSelection: false });
  hideDeleteButton();
  clearSelection();
});

if (undoBtn) undoBtn.addEventListener("click", undoLastAction);

downloadBtn.addEventListener("click", saveAnnotatedPdf);

let zoomRenderTimer = null;
zoomSlider.addEventListener("input", () => {
  zoomValue.textContent = `${zoomSlider.value}%`;
  if (!pdfDocument) return;
  clearTimeout(zoomRenderTimer);
  zoomRenderTimer = setTimeout(async () => {
    const anchor = captureScrollAnchor();
    currentScale = Number(zoomSlider.value) / 100;
    await renderAllPages({ anchor });
  }, 140);
});
