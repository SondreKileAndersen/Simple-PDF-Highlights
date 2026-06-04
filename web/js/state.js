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
