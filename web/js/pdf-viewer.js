async function initialiseLocalServerCheck() {
  try {
    const response = await fetch("/api/health", { cache: "no-store" });
    const data = response.ok ? await response.json() : null;
    localServerAvailable = Boolean(data && data.ok);
  } catch (_error) {
    localServerAvailable = false;
  }
  if (openPdfBtn) {
    if (localServerAvailable) {
      openPdfBtn.title = "Open a PDF with the local file picker so the highlighted copy can be saved beside the original.";
    } else {
      openPdfBtn.title = "Open a PDF in the browser. Saving will use browser download.";
    }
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

  const pageWrap = document.createElement("div");
  pageWrap.className = "pageWrap";
  pageWrap.dataset.pageNumber = String(pageNumber);

  const pageEl = document.createElement("div");
  pageEl.className = "page";
  pageEl.dataset.pageNumber = String(pageNumber);
  pageEl.style.width = `${viewport.width}px`;
  pageEl.style.height = `${viewport.height}px`;

  await renderPageVisual(page, viewport, pageEl);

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

async function renderPageVisual(page, viewport, pageEl) {
  if (pdfjsLib.SVGGraphics) {
    try {
      const operatorListOptions = {};
      if (pdfjsLib.AnnotationMode) operatorListOptions.annotationMode = pdfjsLib.AnnotationMode.DISABLE;
      const operatorList = await page.getOperatorList(operatorListOptions);
      const textlessOperatorList = filterTextOperators(operatorList);
      const svgGraphics = new pdfjsLib.SVGGraphics(page.commonObjs, page.objs);
      svgGraphics.embedFonts = true;
      const svg = await svgGraphics.getSVG(textlessOperatorList, viewport);
      svg.classList.add("pdfPageSvg");
      svg.setAttribute("aria-hidden", "true");
      svg.style.width = `${viewport.width}px`;
      svg.style.height = `${viewport.height}px`;
      pageEl.appendChild(svg);
      pageEl.classList.add("usesTextlessVisual");
      return;
    } catch (error) {
      console.warn("PDF.js SVG rendering failed; falling back to canvas.", error);
    }
  }

  await renderPageCanvas(page, viewport, pageEl);
}

function filterTextOperators(operatorList) {
  const ops = pdfjsLib.OPS || {};
  const beginText = ops.beginText;
  const endText = ops.endText;
  const textOperators = new Set([
    ops.beginText,
    ops.endText,
    ops.setCharSpacing,
    ops.setWordSpacing,
    ops.setHScale,
    ops.setLeading,
    ops.setFont,
    ops.setTextRenderingMode,
    ops.setTextRise,
    ops.moveText,
    ops.setLeadingMoveText,
    ops.setTextMatrix,
    ops.nextLine,
    ops.showText,
    ops.showSpacedText,
    ops.nextLineShowText,
    ops.nextLineSetSpacingShowText,
    ops.paintChar,
    ops.paintCharWithCache
  ].filter((value) => Number.isFinite(value)));

  const fnArray = [];
  const argsArray = [];
  let inTextBlock = false;

  for (let index = 0; index < operatorList.fnArray.length; index += 1) {
    const fn = operatorList.fnArray[index];

    if (fn === beginText) {
      inTextBlock = true;
      continue;
    }

    if (fn === endText) {
      inTextBlock = false;
      continue;
    }

    if (inTextBlock || textOperators.has(fn)) continue;

    fnArray.push(fn);
    argsArray.push(operatorList.argsArray[index]);
  }

  return {
    fnArray,
    argsArray,
    lastChunk: operatorList.lastChunk
  };
}

async function renderPageCanvas(page, viewport, pageEl) {
  const dpr = Math.min(window.devicePixelRatio || 1, 4);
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
}
