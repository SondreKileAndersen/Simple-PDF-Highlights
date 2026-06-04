    /* global pdfjsLib, PDFLib */
    pdfjsLib.GlobalWorkerOptions.workerSrc = "https://unpkg.com/pdfjs-dist@3.11.174/build/pdf.worker.min.js";

    const COLORS = {
      green: { label: "Light green", css: "green", rgb: [0.49, 0.92, 0.61], solid: "rgb(125, 235, 155)" },
      yellow: { label: "Light yellow", css: "yellow", rgb: [1.00, 0.91, 0.36], solid: "rgb(255, 232, 92)" },
      red: { label: "Light red", css: "red", rgb: [1.00, 0.50, 0.50], solid: "rgb(255, 128, 128)" }
    };

    const topBar = document.getElementById("topBar");
    const openPdfBtn = document.getElementById("openPdfBtn");
    const fileInput = document.getElementById("fileInput");
    const viewer = document.getElementById("viewer");
    const dropZone = document.getElementById("dropZone");
    const emptyState = document.getElementById("emptyState");
    const statusEl = document.getElementById("status");
    const popup = document.getElementById("popup");
    const commentInput = document.getElementById("commentInput");
    const commentList = document.getElementById("commentList");
    const deleteFloating = document.getElementById("deleteFloating");
    const trashFloating = document.getElementById("trashFloating");
    const addCommentFloating = document.getElementById("addCommentFloating");
    const saveCommentBtn = document.getElementById("saveCommentBtn");
    const downloadBtn = document.getElementById("downloadBtn");
    const undoBtn = document.getElementById("undoBtn");
    const zoomSlider = document.getElementById("zoomSlider");
    const zoomValue = document.getElementById("zoomValue");
    const includeSummary = document.getElementById("includeSummary");
    const precisionMode = document.getElementById("precisionMode");
    const toast = document.getElementById("toast");

    let pdfDocument = null;
    let originalPdfBytes = null;
    let originalFileName = "highlighted.pdf";
    let currentServerFileId = null;
    let openedFromLocalServer = false;
    let localServerAvailable = false;
    let currentScale = 1.35;
    let pageStates = new Map();
    let annotations = [];
    let actionHistory = [];
    let deletedExistingAnnotationRefs = new Set();
    let importedExistingAnnotationCount = 0;
    let activeDeleteAnnotationId = null;
    let pendingExistingCommentAnnotationId = null;
    let pendingSelection = null;
    let selectionStartPointer = null;
    let suppressNextSelectionCapture = false;
    let areaSelection = null;
    let ignoreOutsidePopupClickUntil = 0;

    initialiseLocalServerCheck();

    openPdfBtn.addEventListener("click", async () => {
      if (localServerAvailable) {
        await openViaLocalFileDialog();
      } else {
        fileInput.click();
      }
    });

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

    async function initialiseLocalServerCheck() {
      try {
        const response = await fetch("/api/health", { cache: "no-store" });
        const data = response.ok ? await response.json() : null;
        localServerAvailable = Boolean(data && data.ok);
      } catch (_error) {
        localServerAvailable = false;
      }
      if (localServerAvailable) {
        openPdfBtn.title = "Open a PDF with the local file picker so the highlighted copy can be saved beside the original.";
      } else {
        openPdfBtn.title = "Open a PDF in the browser. Saving will use browser download.";
      }
    }

    async function openViaLocalFileDialog() {
      try {
        statusEl.textContent = "Opening file picker ...";
        const pickResponse = await fetch("/api/pick-pdf", { cache: "no-store" });
        const picked = await pickResponse.json();
        if (!picked.ok) {
          if (!picked.cancelled) showToast(picked.error || "Could not open the file picker.");
          statusEl.textContent = pdfDocument ? `${pdfDocument.numPages} page(s).` : "Open a PDF to start.";
          return;
        }
        const pdfResponse = await fetch(`/api/pdf/${encodeURIComponent(picked.id)}`, { cache: "no-store" });
        if (!pdfResponse.ok) throw new Error("Could not read the PDF from the local server.");
        const bytes = await pdfResponse.arrayBuffer();
        await openPdfBytes(bytes, picked.name, { serverFileId: picked.id, openedFromServer: true });
        
      } catch (error) {
        console.error(error);
        showToast("Could not open the PDF with the local file picker. Try drag-and-drop or restart the app.");
        statusEl.textContent = pdfDocument ? `${pdfDocument.numPages} page(s).` : "Open a PDF to start.";
      }
    }

    async function openPdfFromFile(file) {
      const bytes = await file.arrayBuffer();
      await openPdfBytes(bytes, file.name || "highlighted.pdf", { serverFileId: null, openedFromServer: false });
    }

    async function openPdfBytes(bytes, fileName, options = {}) {
      try {
        statusEl.textContent = "Opening PDF ...";
        hidePopup({ keepSelection: false });
        clearSelection();
        originalFileName = fileName || "highlighted.pdf";
        currentServerFileId = options.serverFileId || null;
        openedFromLocalServer = Boolean(options.openedFromServer && currentServerFileId);
        originalPdfBytes = bytes.slice(0);
        annotations = [];
        actionHistory = [];
        deletedExistingAnnotationRefs = new Set();
        importedExistingAnnotationCount = 0;
        activeDeleteAnnotationId = null;
        pageStates = new Map();
        viewer.innerHTML = "";
        emptyState.hidden = true;
        emptyState.setAttribute("aria-hidden", "true");
        emptyState.style.display = "none";
        emptyState.style.visibility = "hidden";
        dropZone.classList.add("hasPdf");
        document.body.classList.add("pdfLoaded");

        pdfDocument = await pdfjsLib.getDocument({ data: new Uint8Array(bytes.slice(0)) }).promise;
        await importExistingAnnotations();
        await renderAllPages();
        statusEl.textContent = importedExistingAnnotationCount
          ? `${pdfDocument.numPages} page(s). ${importedExistingAnnotationCount} existing annotation(s) found.`
          : `${pdfDocument.numPages} page(s). Select text to highlight.`;
        updateButtons();
      } catch (error) {
        console.error(error);
        statusEl.textContent = "Could not open the PDF.";
        showToast("Could not open the PDF. Try another file.");
      }
    }

    async function importExistingAnnotations() {
      if (!pdfDocument) return;
      const imported = [];
      for (let pageNumber = 1; pageNumber <= pdfDocument.numPages; pageNumber += 1) {
        let page;
        let pageAnnotations = [];
        try {
          page = await pdfDocument.getPage(pageNumber);
          pageAnnotations = await page.getAnnotations({ intent: "display" });
        } catch (error) {
          console.warn("Could not read existing PDF annotations on page", pageNumber, error);
          continue;
        }

        pageAnnotations.forEach((item, index) => {
          const subtype = String(item.subtype || "").toLowerCase();
          const annotationType = Number(item.annotationType || 0);
          const isHighlight = subtype === "highlight" || annotationType === 9;
          const isTextComment = subtype === "text" || annotationType === 1;
          const isFreeText = subtype === "freetext" || annotationType === 3;
          const existingRef = item.id ? String(item.id) : "";
          const comment = isHighlight ? getPdfJsAnnotationContents(item) : getPdfJsAnnotationComment(item);
          const colorKey = mapPdfJsColorToColorKey(item.color);

          if (isHighlight) {
            const rects = extractPdfJsHighlightRects(item);
            if (!rects.length) return;
            imported.push({
              id: `existing-${pageNumber}-${index}-${existingRef || Math.random().toString(36).slice(2)}`,
              pageNumber,
              rects,
              colorKey,
              comment,
              text: "",
              source: "existing",
              kind: "highlight",
              existingSubtype: "Highlight",
              existingRef
            });
            return;
          }

          if (isTextComment || isFreeText) {
            if (!comment && !isFreeText) return;
            const rect = pdfJsRectToPdfRect(item.rect) || { x: 12, y: 12, width: 18, height: 18 };
            imported.push({
              id: `existing-${pageNumber}-${index}-${existingRef || Math.random().toString(36).slice(2)}`,
              pageNumber,
              rects: [rect],
              colorKey,
              comment: comment || "Comment",
              text: "",
              source: "existing",
              kind: "comment",
              existingSubtype: isFreeText ? "FreeText" : "Text",
              existingRef
            });
          }
        });
      }

      annotations.push(...imported);
      importedExistingAnnotationCount = imported.length;
      if (imported.length) {
        
      }
    }

    function getPdfJsAnnotationContents(item) {
      const candidates = [
        item.contents,
        item.content,
        item.contentsObj && item.contentsObj.str
      ];
      for (const value of candidates) {
        if (typeof value === "string" && value.trim()) return value.trim();
      }
      return "";
    }

    function getPdfJsAnnotationComment(item) {
      const directComment = getPdfJsAnnotationContents(item);
      if (directComment) return directComment;
      const candidates = [
        item.title,
        item.titleObj && item.titleObj.str
      ];
      for (const value of candidates) {
        if (typeof value === "string" && value.trim()) return value.trim();
      }
      return "";
    }

    function pdfJsRectToPdfRect(rect) {
      if (!Array.isArray(rect) || rect.length < 4) return null;
      const x1 = Number(rect[0]);
      const y1 = Number(rect[1]);
      const x2 = Number(rect[2]);
      const y2 = Number(rect[3]);
      if (![x1, y1, x2, y2].every(Number.isFinite)) return null;
      return {
        x: Math.min(x1, x2),
        y: Math.min(y1, y2),
        width: Math.abs(x2 - x1),
        height: Math.abs(y2 - y1)
      };
    }

    function extractPdfJsHighlightRects(item) {
      const quadRects = quadPointsToPdfRects(item.quadPoints);
      if (quadRects.length) return quadRects;
      const fallback = pdfJsRectToPdfRect(item.rect);
      return fallback ? [fallback] : [];
    }

    function quadPointsToPdfRects(quadPoints) {
      const numbers = [];
      const collect = (value) => {
        if (typeof value === "number" && Number.isFinite(value)) {
          numbers.push(value);
          return;
        }
        if (Array.isArray(value)) {
          value.forEach(collect);
          return;
        }
        if (value && typeof value === "object") {
          if (typeof value.x === "number" && typeof value.y === "number") {
            numbers.push(value.x, value.y);
            return;
          }
          ["x1", "y1", "x2", "y2", "x3", "y3", "x4", "y4"].forEach((key) => {
            if (typeof value[key] === "number" && Number.isFinite(value[key])) numbers.push(value[key]);
          });
        }
      };
      collect(quadPoints);

      const rects = [];
      for (let index = 0; index + 7 < numbers.length; index += 8) {
        const xs = [numbers[index], numbers[index + 2], numbers[index + 4], numbers[index + 6]];
        const ys = [numbers[index + 1], numbers[index + 3], numbers[index + 5], numbers[index + 7]];
        const minX = Math.min(...xs);
        const maxX = Math.max(...xs);
        const minY = Math.min(...ys);
        const maxY = Math.max(...ys);
        if (maxX - minX > 0.5 && maxY - minY > 0.5) {
          rects.push({ x: minX, y: minY, width: maxX - minX, height: maxY - minY });
        }
      }
      return rects;
    }

    function mapPdfJsColorToColorKey(color) {
      if (!color || color.length < 3) return "yellow";
      const rgbValues = Array.from(color).slice(0, 3).map((value) => Number(value));
      const rgbUnit = rgbValues.map((value) => value > 1 ? value / 255 : value);
      let bestKey = "yellow";
      let bestDistance = Number.POSITIVE_INFINITY;
      for (const [key, info] of Object.entries(COLORS)) {
        const distance = info.rgb.reduce((sum, channel, index) => sum + Math.pow(channel - rgbUnit[index], 2), 0);
        if (distance < bestDistance) {
          bestDistance = distance;
          bestKey = key;
        }
      }
      return bestKey;
    }

    async function renderAllPages(options = {}) {
      if (!pdfDocument) return;
      const anchor = options.anchor || null;
      hidePopup({ keepSelection: false });
      hideDeleteButton();
      viewer.innerHTML = "";
      viewer.classList.toggle("precisionMode", precisionMode.checked);
      pageStates.clear();
      statusEl.textContent = "Rendering pages ...";
      for (let pageNumber = 1; pageNumber <= pdfDocument.numPages; pageNumber += 1) {
        await renderPage(pageNumber);
      }
      redrawAllAnnotationLayers();
      updateCommentList();
      updateButtons();
      if (anchor) await restoreScrollAnchor(anchor);
      statusEl.textContent = `${pdfDocument.numPages} page(s).`;
    }

    async function renderPage(pageNumber) {
      const page = await pdfDocument.getPage(pageNumber);
      const viewport = page.getViewport({ scale: currentScale });
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      const pageWrap = document.createElement("div");
      pageWrap.className = "pageWrap";
      pageWrap.dataset.pageNumber = String(pageNumber);

      const pageEl = document.createElement("div");
      pageEl.className = "page";
      pageEl.dataset.pageNumber = String(pageNumber);
      pageEl.style.width = `${viewport.width}px`;
      pageEl.style.height = `${viewport.height}px`;

      const canvas = document.createElement("canvas");
      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;
      pageEl.appendChild(canvas);

      const context = canvas.getContext("2d", { alpha: false });
      context.save();
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.restore();
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      const renderOptions = { canvasContext: context, viewport, background: "#ffffff" };
      if (pdfjsLib.AnnotationMode) renderOptions.annotationMode = pdfjsLib.AnnotationMode.DISABLE;
      await page.render(renderOptions).promise;

      const textLayer = document.createElement("div");
      textLayer.className = "textLayer";
      textLayer.style.width = `${viewport.width}px`;
      textLayer.style.height = `${viewport.height}px`;
      textLayer.style.setProperty("--scale-factor", String(currentScale));
      pageEl.appendChild(textLayer);

      const annotationLayer = document.createElement("div");
      annotationLayer.className = "annotationLayer";
      pageEl.appendChild(annotationLayer);

      const commentLayer = document.createElement("div");
      commentLayer.className = "pageComments";
      commentLayer.style.height = `${viewport.height}px`;

      pageWrap.appendChild(pageEl);
      pageWrap.appendChild(commentLayer);
      viewer.appendChild(pageWrap);
      pageStates.set(pageNumber, { page, viewport, pageWrap, pageEl, annotationLayer, commentLayer });

      const textContent = await page.getTextContent();
      const renderTask = pdfjsLib.renderTextLayer({
        textContentSource: textContent,
        container: textLayer,
        viewport,
        textDivs: []
      });
      await renderTask.promise;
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

    function showPopup(clientX, clientY) {
      popup.hidden = false;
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

    function openCommentPopupForAnnotation(annotationId, clientX, clientY) {
      const annotation = annotations.find((item) => item.id === annotationId);
      if (!annotation) return;
      pendingSelection = null;
      pendingExistingCommentAnnotationId = annotationId;
      commentInput.value = annotation.comment || "";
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
      annotation.colorKey = colorKey;
      annotation.kind = annotation.kind || "highlight";

      if (annotation.source === "existing" && annotation.existingRef) {
        deletedExistingAnnotationRefs.add(normalizePdfAnnotationRefId(annotation.existingRef));
        annotation.source = "new";
      }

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

    async function saveAnnotatedPdf() {
      if (!originalPdfBytes || !hasUnsavedChanges()) {
        showToast("No changes to save.");
        return;
      }

      try {
        statusEl.textContent = "Creating PDF ...";
        downloadBtn.disabled = true;
        const { PDFDocument, StandardFonts, PDFName, PDFArray, PDFHexString, PDFNumber } = PDFLib;
        const pdfDoc = await PDFDocument.load(originalPdfBytes.slice(0), { ignoreEncryption: true });
        const pages = pdfDoc.getPages();
        const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
        const newAnnotations = annotations.filter((annotation) => annotation.source !== "existing");

        if (deletedExistingAnnotationRefs.size) {
          removeExistingPdfAnnotations({ PDFName, PDFArray, pdfDoc, pages, deletedIds: deletedExistingAnnotationRefs });
        }

        for (const annotation of newAnnotations) {
          const pageIndex = annotation.pageNumber - 1;
          const page = pages[pageIndex];
          if (!page || annotation.kind === "comment") continue;
          const color = COLORS[annotation.colorKey].rgb;
          try {
            addHighlightAnnotation({ PDFName, PDFArray, PDFHexString, PDFNumber, pdfDoc, page, annotation, color });
          } catch (highlightError) {
            console.warn("Could not add a real PDF highlight, using flat fallback:", highlightError);
            const { rgb } = PDFLib;
            for (const rect of annotation.rects) {
              page.drawRectangle({
                x: rect.x,
                y: rect.y,
                width: rect.width,
                height: rect.height,
                color: rgb(color[0], color[1], color[2]),
                opacity: 0.14
              });
            }
          }
        }

        if (includeSummary.checked && annotations.some((annotation) => annotation.comment)) {
          addSummaryPage(pdfDoc, font, annotations);
        }

        const pdfBytes = await pdfDoc.save();
        await savePdfBytes(pdfBytes);
        statusEl.textContent = "PDF saved.";
      } catch (error) {
        console.error(error);
        statusEl.textContent = "Could not create PDF.";
        showToast("Could not create the PDF. See the console for details.");
      } finally {
        updateButtons();
      }
    }

    async function savePdfBytes(pdfBytes) {
      if (openedFromLocalServer && currentServerFileId) {
        const response = await fetch(`/api/save-pdf?id=${encodeURIComponent(currentServerFileId)}`, {
          method: "POST",
          headers: { "Content-Type": "application/pdf" },
          body: pdfBytes
        });
        const result = await response.json();
        if (!result.ok) throw new Error(result.error || "Could not save the PDF locally.");
        showToast(`Saved as ${result.name}`);
        return;
      }

      const blob = new Blob([pdfBytes], { type: "application/pdf" });
      const suggestedName = makeDownloadName(originalFileName);
      if (window.showSaveFilePicker) {
        try {
          const handle = await window.showSaveFilePicker({
            suggestedName,
            types: [{ description: "PDF", accept: { "application/pdf": [".pdf"] } }]
          });
          const writable = await handle.createWritable();
          await writable.write(blob);
          await writable.close();
          showToast(`Saved as ${suggestedName}`);
          return;
        } catch (error) {
          if (error && error.name === "AbortError") {
            showToast("Save cancelled.");
            return;
          }
        }
      }

      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = suggestedName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast("The highlighted PDF is downloading.");
    }

    function removeExistingPdfAnnotations({ PDFName, PDFArray, pdfDoc, pages, deletedIds }) {
      const annotsKey = PDFName.of("Annots");
      for (const page of pages) {
        const annots = page.node.lookupMaybe(annotsKey, PDFArray);
        if (!annots) continue;
        const kept = [];
        for (let index = 0; index < annots.size(); index += 1) {
          const ref = annots.get(index);
          const refId = normalizePdfAnnotationRefId(String(ref));
          if (deletedIds.has(refId)) continue;
          kept.push(ref);
        }
        if (kept.length === annots.size()) continue;
        if (!kept.length && typeof page.node.delete === "function") {
          page.node.delete(annotsKey);
          continue;
        }
        const newAnnots = pdfDoc.context.obj([]);
        kept.forEach((ref) => newAnnots.push(ref));
        page.node.set(annotsKey, newAnnots);
      }
    }

    function normalizePdfAnnotationRefId(value) {
      let text = String(value || "").trim();
      text = text.replace(/\s+/g, "");
      const refMatch = text.match(/^(\d+)(\d+)R$/);
      if (refMatch && refMatch[2] === "0") return `${refMatch[1]}R`;
      return text;
    }

    function addHighlightAnnotation({ PDFName, PDFArray, PDFHexString, PDFNumber, pdfDoc, page, annotation, color }) {
      const bounds = getAnnotationPdfBounds(annotation);
      const padding = 1.5;
      const rect = [
        bounds.minX - padding,
        bounds.minY - padding,
        bounds.maxX + padding,
        bounds.maxY + padding
      ];
      const quadNumbers = [];
      for (const item of annotation.rects) {
        const x1 = item.x;
        const y1 = item.y;
        const x2 = item.x + item.width;
        const y2 = item.y + item.height;
        quadNumbers.push(x1, y2, x2, y2, x1, y1, x2, y1);
      }

      const highlight = pdfDoc.context.obj({
        Type: PDFName.of("Annot"),
        Subtype: PDFName.of("Highlight"),
        Rect: rect,
        QuadPoints: quadNumbers,
        Contents: PDFHexString.fromText(annotation.comment || ""),
        T: PDFHexString.fromText("Simple PDF highlights"),
        Subj: PDFHexString.fromText(annotation.comment ? "Comment" : "Highlight"),
        NM: PDFHexString.fromText(annotation.id),
        C: color,
        CA: PDFNumber.of(0.16),
        F: 4
      });

      const highlightRef = pdfDoc.context.register(highlight);
      const annotsKey = PDFName.of("Annots");
      let annots = page.node.lookupMaybe(annotsKey, PDFArray);
      if (!annots) {
        annots = pdfDoc.context.obj([]);
        page.node.set(annotsKey, annots);
      }
      annots.push(highlightRef);
    }

    function drawVisibleCommentBox(page, font, annotation, color, info) {
      const { rgb } = PDFLib;
      const pageHeight = info.pageHeight;
      const boxWidth = Math.max(190, info.commentMargin - 24);
      const fontSize = 8.5;
      const lineHeight = 10.5;
      const padding = 5;
      const maxTextWidth = boxWidth - padding * 2;
      const maxBoxHeight = Math.max(36, pageHeight - 24);
      const maxLines = Math.max(1, Math.floor((maxBoxHeight - padding * 2) / lineHeight));
      const allLines = wrapTextToPdfWidth(annotation.comment, font, fontSize, maxTextWidth);
      const lines = allLines.slice(0, maxLines);
      if (allLines.length > maxLines && lines.length) {
        lines[lines.length - 1] = fitPdfLine(`${lines[lines.length - 1]} â€¦`, font, fontSize, maxTextWidth);
      }
      const boxHeight = Math.min(maxBoxHeight, Math.max(24, lines.length * lineHeight + padding * 2));
      const x = info.originalWidth + 10;

      let y = rectTopY(annotation) - boxHeight;
      y = Math.min(y, info.nextCommentTopY - boxHeight);
      y = clamp(y, 12, pageHeight - boxHeight - 12);
      info.nextCommentTopY = y - 8;

      page.drawRectangle({
        x,
        y,
        width: boxWidth,
        height: boxHeight,
        color: rgb(1, 1, 1),
        opacity: 0.94,
        borderColor: rgb(color[0], color[1], color[2]),
        borderWidth: 1.2
      });

      let textY = y + boxHeight - padding - fontSize;
      for (const line of lines) {
        page.drawText(toWinAnsi(line), {
          x: x + padding,
          y: textY,
          size: fontSize,
          font,
          color: rgb(0.06, 0.08, 0.12)
        });
        textY -= lineHeight;
      }
    }

    function rectTopY(annotation) {
      const first = annotation.rects[0];
      return first.y + first.height;
    }

    function getAnnotationPdfBounds(annotation) {
      const rects = annotation.rects && annotation.rects.length ? annotation.rects : [{ x: 0, y: 0, width: 0, height: 0 }];
      return rects.reduce((bounds, rect) => ({
        minX: Math.min(bounds.minX, rect.x),
        minY: Math.min(bounds.minY, rect.y),
        maxX: Math.max(bounds.maxX, rect.x + rect.width),
        maxY: Math.max(bounds.maxY, rect.y + rect.height)
      }), {
        minX: Number.POSITIVE_INFINITY,
        minY: Number.POSITIVE_INFINITY,
        maxX: Number.NEGATIVE_INFINITY,
        maxY: Number.NEGATIVE_INFINITY
      });
    }

    function addStickyNote({ PDFName, PDFArray, PDFHexString, pdfDoc, page, annotation, color, info }) {
      const size = 18;
      const pageWidth = page.getWidth();
      const pageHeight = page.getHeight();
      const bounds = getAnnotationPdfBounds(annotation);
      const x = clamp(bounds.maxX + 4, 2, pageWidth - size - 2);
      const y = clamp(bounds.maxY - size, 2, pageHeight - size - 2);
      const body = annotation.comment;

      const note = pdfDoc.context.obj({
        Type: PDFName.of("Annot"),
        Subtype: PDFName.of("Text"),
        Rect: [x, y, x + size, y + size],
        Contents: PDFHexString.fromText(body),
        T: PDFHexString.fromText("Simple PDF highlights"),
        Subj: PDFHexString.fromText("Comment"),
        NM: PDFHexString.fromText(annotation.id),
        Name: PDFName.of("Comment"),
        Open: false,
        C: color,
        F: 4
      });

      const noteRef = pdfDoc.context.register(note);
      const annotsKey = PDFName.of("Annots");
      let annots = page.node.lookupMaybe(annotsKey, PDFArray);
      if (!annots) {
        annots = pdfDoc.context.obj([]);
        page.node.set(annotsKey, annots);
      }
      annots.push(noteRef);
    }

    function addSummaryPage(pdfDoc, font, items) {
      const { rgb } = PDFLib;
      let page = pdfDoc.addPage([595, 842]);
      let y = 795;
      const margin = 45;
      const lineHeight = 14;

      const drawLine = (text, size = 10, bold = false) => {
        if (y < 50) {
          page = pdfDoc.addPage([595, 842]);
          y = 795;
        }
        page.drawText(toWinAnsi(text), {
          x: margin,
          y,
          size,
          font,
          color: bold ? rgb(0.05, 0.09, 0.16) : rgb(0.15, 0.18, 0.23)
        });
        y -= lineHeight;
      };

      drawLine("Comment list", 16, true);
      y -= 6;

      items.filter((item) => item.comment).forEach((item, index) => {
        const colorLabel = COLORS[item.colorKey].label;
        drawLine(`${index + 1}. Page ${item.pageNumber} - ${colorLabel}`, 11, true);
        wrapText(`Comment: ${item.comment}`, 78).forEach((line) => drawLine(line, 10));
        y -= 8;
      });
    }

    function wrapText(text, maxLength) {
      const rawWords = String(text).replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
      const words = [];
      for (const rawWord of rawWords) {
        if (rawWord.length <= maxLength) {
          words.push(rawWord);
          continue;
        }
        for (let index = 0; index < rawWord.length; index += maxLength) {
          words.push(rawWord.slice(index, index + maxLength));
        }
      }
      const lines = [];
      let line = "";
      for (const word of words) {
        const test = line ? `${line} ${word}` : word;
        if (test.length > maxLength && line) {
          lines.push(line);
          line = word;
        } else {
          line = test;
        }
      }
      if (line) lines.push(line);
      return lines;
    }

    function wrapTextToPdfWidth(text, font, fontSize, maxWidth) {
      const rawWords = String(text).replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
      const words = [];
      for (const rawWord of rawWords) {
        if (font.widthOfTextAtSize(toWinAnsi(rawWord), fontSize) <= maxWidth) {
          words.push(rawWord);
          continue;
        }
        let chunk = "";
        for (const char of rawWord) {
          const test = chunk + char;
          if (chunk && font.widthOfTextAtSize(toWinAnsi(test), fontSize) > maxWidth) {
            words.push(chunk);
            chunk = char;
          } else {
            chunk = test;
          }
        }
        if (chunk) words.push(chunk);
      }

      const lines = [];
      let line = "";
      for (const word of words) {
        const test = line ? `${line} ${word}` : word;
        if (font.widthOfTextAtSize(toWinAnsi(test), fontSize) > maxWidth && line) {
          lines.push(line);
          line = word;
        } else {
          line = test;
        }
      }
      if (line) lines.push(line);
      return lines.length ? lines : [""];
    }

    function fitPdfLine(text, font, fontSize, maxWidth) {
      let result = String(text);
      while (result.length > 1 && font.widthOfTextAtSize(toWinAnsi(result), fontSize) > maxWidth) {
        result = `${result.slice(0, -2)}â€¦`;
      }
      return result;
    }

    function toWinAnsi(text) {
      return String(text).replace(/[^\u0009\u000a\u000d\u0020-\u007e\u00a0-\u00ff]/g, "?");
    }

    function makeDownloadName(fileName) {
      const clean = (fileName || "highlighted.pdf").replace(/\.pdf$/i, "");
      return `${clean}_highlighted.pdf`;
    }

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
