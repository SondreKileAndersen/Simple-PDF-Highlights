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
      const color = getHighlightRgb(annotation.colorKey);
      const opacity = getHighlightOpacity(annotation.colorKey);
      try {
        addHighlightAnnotation({ PDFName, PDFArray, PDFHexString, PDFNumber, pdfDoc, page, annotation, color, opacity });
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
            opacity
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

function addHighlightAnnotation({ PDFName, PDFArray, PDFHexString, PDFNumber, pdfDoc, page, annotation, color, opacity }) {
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
    CA: PDFNumber.of(opacity),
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
