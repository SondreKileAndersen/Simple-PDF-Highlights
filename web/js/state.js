/* global pdfjsLib, PDFLib */
pdfjsLib.GlobalWorkerOptions.workerSrc = "https://unpkg.com/pdfjs-dist@3.11.174/build/pdf.worker.min.js";

const COLORS = {
  green: { label: "Light green", css: "green", hex: "#7deb9b", rgb: [0.49, 0.92, 0.61], solid: "rgb(125, 235, 155)" },
  yellow: { label: "Light yellow", css: "yellow", hex: "#ffe85c", rgb: [1.00, 0.91, 0.36], solid: "rgb(255, 232, 92)" },
  red: { label: "Light red", css: "red", hex: "#ff8080", rgb: [1.00, 0.50, 0.50], solid: "rgb(255, 128, 128)" }
};

const topBar = document.getElementById("topBar");
const openPdfBtn = document.getElementById("openPdfBtn");
const uploadBtn = document.getElementById("uploadBtn");
const fileInput = document.getElementById("fileInput");
const viewer = document.getElementById("viewer");
const dropZone = document.getElementById("dropZone");
const emptyState = document.getElementById("emptyState");
const statusEl = document.getElementById("status") || { textContent: "" };
const popup = document.getElementById("popup");
const commentInput = document.getElementById("commentInput");
const commentList = document.getElementById("commentList");
const deleteFloating = document.getElementById("deleteFloating");
const trashFloating = document.getElementById("trashFloating");
const addCommentFloating = document.getElementById("addCommentFloating");
const saveCommentBtn = document.getElementById("saveCommentBtn");
const downloadBtn = document.getElementById("downloadBtn");
const settingsBtn = document.getElementById("settingsBtn");
const settingsPanel = document.getElementById("settingsPanel");
const settingsRows = document.getElementById("settingsRows");
const settingsConnector = document.getElementById("settingsConnector");
const settingsConnectorTop = settingsConnector ? settingsConnector.querySelector(".settingsConnectorPart.top") : null;
const settingsConnectorBottom = settingsConnector ? settingsConnector.querySelector(".settingsConnectorPart.bottom") : null;
const addColorBtn = document.getElementById("addColorBtn");
const opacityLinkBtn = document.getElementById("opacityLinkBtn");
const colorDeleteDialog = document.getElementById("colorDeleteDialog");
const deleteColorAndHighlightsBtn = document.getElementById("deleteColorAndHighlightsBtn");
const reassignColorChoices = document.getElementById("reassignColorChoices");
const reassignColorBtn = document.getElementById("reassignColorBtn");
const cancelDeleteColorBtn = document.getElementById("cancelDeleteColorBtn");
const undoBtn = document.getElementById("undoBtn");
const zoomSlider = document.getElementById("zoomSlider");
const zoomInBtn = document.getElementById("zoomInBtn");
const zoomOutBtn = document.getElementById("zoomOutBtn");
const zoomValue = document.getElementById("zoomValue");
const includeSummary = document.getElementById("includeSummary");
const precisionMode = document.getElementById("precisionMode");
const instantMarkerToggle = document.getElementById("instantMarkerToggle");
const toast = document.getElementById("toast");

const highlightSettings = {
  useGlobalOpacity: true,
  globalOpacity: 14,
  colorOrder: ["green", "yellow", "red"],
  nextColorIndex: 1,
  colors: {
    green: { hex: COLORS.green.hex, opacity: 14 },
    yellow: { hex: COLORS.yellow.hex, opacity: 14 },
    red: { hex: COLORS.red.hex, opacity: 14 }
  }
};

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
let lastSelectedColorKey = "yellow";
let selectionStartPointer = null;
let suppressNextSelectionCapture = false;
let areaSelection = null;
let ignoreOutsidePopupClickUntil = 0;
let pendingDeleteColorKey = null;
let pendingReassignColorKey = null;
