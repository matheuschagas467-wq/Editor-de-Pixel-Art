/* ═══════════════════════════════════════════════════════════════
   PixelForge — Pixel Art Editor
   Ferramentas: lápis, borracha, balde (BFS), conta-gotas,
                linha (Bresenham), retângulo
   Recursos   : undo/redo (stack), multi-frame, animação preview,
                export PNG (1×/4×/8×) e SVG, paleta, recentes,
                zoom, grade, pincel 1–3
═══════════════════════════════════════════════════════════════ */
'use strict';

// ── Canvas elements ──────────────────────────────────────────
const mainCanvas = document.getElementById('main-canvas');
const overCanvas = document.getElementById('over-canvas');
const mainCtx    = mainCanvas.getContext('2d');
const overCtx    = overCanvas.getContext('2d');
const prevCanvas = document.getElementById('preview-canvas');
const prevCtx    = prevCanvas.getContext('2d');

// ── State ────────────────────────────────────────────────────
let GRID      = 32;       // columns = rows
let CELL      = 14;       // px per pixel at 100% zoom
let showGrid  = true;
let zoomLevel = 1;        // zoom multiplier
let brushSize = 1;

let primaryColor   = '#f472b6';
let secondaryColor = '#1e1b2e';
let activeTool     = 'pencil';

// Drawing state
let isDrawing   = false;
let lastCell    = null;   // {r,c} last painted cell
let lineStart   = null;   // for line/rect tools
let previewGrid = null;   // snapshot before stroke (for line/rect preview)

// ── Frames ───────────────────────────────────────────────────
// Each frame is a Uint32Array of GRID*GRID packed ARGB pixels (0 = transparent)
let frames       = [];
let activeFrame  = 0;
let fpsValue     = 8;
let previewTimer = null;
let previewFrame = 0;

// ── History (undo/redo) per frame ────────────────────────────
// history[frameIdx] = { past: [], future: [] }
let history = [];

// ── Recent colours ───────────────────────────────────────────
let recentColors = [];
const MAX_RECENT = 10;

// ── Palette ──────────────────────────────────────────────────
const PALETTE = [
  '#000000','#1a1a2e','#16213e','#0f3460','#533483','#7b2d8b',
  '#c0392b','#e74c3c','#e67e22','#f39c12','#f1c40f','#2ecc71',
  '#27ae60','#1abc9c','#16a085','#2980b9','#3498db','#8e44ad',
  '#9b59b6','#34495e','#ffffff','#ecf0f1','#bdc3c7','#95a5a6',
  '#f472b6','#818cf8','#34d399','#fbbf24','#f87171','#60a5fa',
  '#a78bfa','#fb923c',
];

// ══════════════════════════════════════════════════════════════
// Init
// ══════════════════════════════════════════════════════════════
function init() {
  buildPalette();
  addFrame();          // first frame
  resizeGrid(32);
  zoomFit();
  startPreviewLoop();
}

// ── Build palette ─────────────────────────────────────────────
function buildPalette() {
  const el = document.getElementById('palette');
  el.innerHTML = '';
  PALETTE.forEach(hex => {
    const s = document.createElement('div');
    s.className   = 'pal-swatch';
    s.style.background = hex;
    s.title = hex;
    s.onclick = () => setPrimaryColor(hex);
    el.appendChild(s);
  });
}

// ══════════════════════════════════════════════════════════════
// Grid / Canvas resize
// ══════════════════════════════════════════════════════════════
function resizeGrid(n) {
  n = +n;
  if (n === GRID) return;

  // Migrate existing frames by cropping / padding
  const oldG = GRID;
  GRID = n;

  frames = frames.map(frame => {
    const next = new Uint32Array(n * n);
    for (let r = 0; r < Math.min(n, oldG); r++) {
      for (let c = 0; c < Math.min(n, oldG); c++) {
        next[r * n + c] = frame[r * oldG + c];
      }
    }
    return next;
  });

  // Reset histories on resize
  history = frames.map(() => ({ past: [], future: [] }));

  document.getElementById('inf-size').textContent = `${n}×${n}`;
  zoomFit();
  renderAll();
}

// ── Compute pixel size for current zoom ───────────────────────
function cellSize() { return CELL * zoomLevel; }

// ── Resize canvases to match grid×cell ───────────────────────
function syncCanvasSize() {
  const sz = GRID * cellSize();
  mainCanvas.width  = overCanvas.width  = sz;
  mainCanvas.height = overCanvas.height = sz;
}

// ══════════════════════════════════════════════════════════════
// Render
// ══════════════════════════════════════════════════════════════
function renderAll() {
  syncCanvasSize();
  renderMain();
  renderFrameThumbs();
  updateInfo(null, null);
}

function renderMain() {
  const cs = cellSize();
  const sz = GRID * cs;
  const frame = frames[activeFrame];

  mainCtx.clearRect(0, 0, sz, sz);

  // Draw pixels
  for (let r = 0; r < GRID; r++) {
    for (let c = 0; c < GRID; c++) {
      const packed = frame[r * GRID + c];
      if (!packed) continue;
      mainCtx.fillStyle = unpackColor(packed);
      mainCtx.fillRect(c * cs, r * cs, cs, cs);
    }
  }

  // Grid lines
  if (showGrid && cs >= 4) {
    mainCtx.strokeStyle = 'rgba(255,255,255,0.07)';
    mainCtx.lineWidth   = 0.5;
    for (let i = 0; i <= GRID; i++) {
      mainCtx.beginPath();
      mainCtx.moveTo(i * cs, 0);
      mainCtx.lineTo(i * cs, sz);
      mainCtx.stroke();
      mainCtx.beginPath();
      mainCtx.moveTo(0, i * cs);
      mainCtx.lineTo(sz, i * cs);
      mainCtx.stroke();
    }
  }
}

// ── Overlay (preview for line/rect) ──────────────────────────
function clearOverlay() {
  overCtx.clearRect(0, 0, overCanvas.width, overCanvas.height);
}

function renderOverlay(cells, color) {
  clearOverlay();
  const cs = cellSize();
  overCtx.fillStyle = color;
  cells.forEach(([r, c]) => {
    if (r >= 0 && r < GRID && c >= 0 && c < GRID)
      overCtx.fillRect(c * cs, r * cs, cs, cs);
  });
}

// ── Frame thumbnails ─────────────────────────────────────────
function renderFrameThumbs() {
  document.querySelectorAll('.frame-thumb').forEach((canvas, i) => {
    const ctx  = canvas.getContext('2d');
    const sz   = canvas.width;
    const cs   = sz / GRID;
    ctx.clearRect(0, 0, sz, sz);
    const frame = frames[i];
    for (let r = 0; r < GRID; r++) {
      for (let c = 0; c < GRID; c++) {
        const packed = frame[r * GRID + c];
        if (!packed) continue;
        ctx.fillStyle = unpackColor(packed);
        ctx.fillRect(c * cs, r * cs, cs, cs);
      }
    }
  });
}

// ══════════════════════════════════════════════════════════════
// Preview animation
// ══════════════════════════════════════════════════════════════
function startPreviewLoop() {
  if (previewTimer) clearInterval(previewTimer);
  previewTimer = setInterval(() => {
    if (frames.length > 1) {
      previewFrame = (previewFrame + 1) % frames.length;
    } else {
      previewFrame = 0;
    }
    renderPreview();
  }, 1000 / fpsValue);
}

function renderPreview() {
  const sz = prevCanvas.width;
  const cs = sz / GRID;
  prevCtx.clearRect(0, 0, sz, sz);
  const frame = frames[previewFrame] || frames[0];
  for (let r = 0; r < GRID; r++) {
    for (let c = 0; c < GRID; c++) {
      const packed = frame[r * GRID + c];
      if (!packed) continue;
      prevCtx.fillStyle = unpackColor(packed);
      prevCtx.fillRect(c * cs, r * cs, cs, cs);
    }
  }
}

function setFPS(v) {
  fpsValue = Math.max(1, Math.min(60, v));
  startPreviewLoop();
}

// ══════════════════════════════════════════════════════════════
// Frame management
// ══════════════════════════════════════════════════════════════
function addFrame() {
  frames.push(new Uint32Array(GRID * GRID));
  history.push({ past: [], future: [] });
  switchFrame(frames.length - 1);
  buildFrameList();
}

function deleteFrame(idx) {
  if (frames.length === 1) return; // keep at least one
  frames.splice(idx, 1);
  history.splice(idx, 1);
  activeFrame = Math.min(activeFrame, frames.length - 1);
  buildFrameList();
  renderAll();
}

function switchFrame(idx) {
  activeFrame = idx;
  buildFrameList();
  renderAll();
}

function buildFrameList() {
  const list = document.getElementById('frames-list');
  list.innerHTML = '';
  frames.forEach((_, i) => {
    const div = document.createElement('div');
    div.className = `frame-item${i === activeFrame ? ' active' : ''}`;
    div.onclick   = () => switchFrame(i);

    const thumb = document.createElement('canvas');
    thumb.className = 'frame-thumb';
    thumb.width = thumb.height = 28;

    const label = document.createElement('span');
    label.className = 'frame-label';
    label.textContent = `#${i + 1}`;

    const del = document.createElement('button');
    del.className   = 'frame-del';
    del.textContent = '×';
    del.title       = 'Deletar frame';
    del.onclick = (e) => { e.stopPropagation(); deleteFrame(i); };

    div.appendChild(thumb);
    div.appendChild(label);
    if (frames.length > 1) div.appendChild(del);
    list.appendChild(div);
  });
  renderFrameThumbs();
}

// ══════════════════════════════════════════════════════════════
// History (undo / redo)
// ══════════════════════════════════════════════════════════════
function snapshot() {
  const h = history[activeFrame];
  h.past.push(frames[activeFrame].slice());
  if (h.past.length > 50) h.past.shift();
  h.future = [];
  refreshUndoRedo();
}

function undo() {
  const h = history[activeFrame];
  if (!h.past.length) return;
  h.future.push(frames[activeFrame].slice());
  frames[activeFrame] = h.past.pop();
  refreshUndoRedo();
  renderAll();
}

function redo() {
  const h = history[activeFrame];
  if (!h.future.length) return;
  h.past.push(frames[activeFrame].slice());
  frames[activeFrame] = h.future.pop();
  refreshUndoRedo();
  renderAll();
}

function refreshUndoRedo() {
  const h = history[activeFrame];
  document.getElementById('btn-undo').disabled = h.past.length   === 0;
  document.getElementById('btn-redo').disabled = h.future.length === 0;
}

// ══════════════════════════════════════════════════════════════
// Tools
// ══════════════════════════════════════════════════════════════
function setTool(t) {
  activeTool = t;
  document.querySelectorAll('.tool-btn').forEach(b =>
    b.classList.toggle('active', b.dataset.tool === t));
}

function setBrush(n) {
  brushSize = n;
  document.querySelectorAll('.brush-btn').forEach(b =>
    b.classList.toggle('active', +b.dataset.size === n));
}

// ── Paint pixel (with brush size) ────────────────────────────
function paintAt(r, c, color) {
  const half   = Math.floor(brushSize / 2);
  const packed = color ? packColor(color) : 0;
  for (let dr = -half; dr < brushSize - half; dr++) {
    for (let dc = -half; dc < brushSize - half; dc++) {
      const nr = r + dr, nc = c + dc;
      if (nr >= 0 && nr < GRID && nc >= 0 && nc < GRID)
        frames[activeFrame][nr * GRID + nc] = packed;
    }
  }
}

// ── Flood fill (BFS) ─────────────────────────────────────────
function floodFill(r, c, newColor) {
  const frame     = frames[activeFrame];
  const target    = frame[r * GRID + c];
  const replacement = packColor(newColor);
  if (target === replacement) return;

  const queue = [[r, c]];
  const seen  = new Uint8Array(GRID * GRID);
  seen[r * GRID + c] = 1;

  while (queue.length) {
    const [cr, cc] = queue.pop();
    frame[cr * GRID + cc] = replacement;
    const neighbors = [[cr-1,cc],[cr+1,cc],[cr,cc-1],[cr,cc+1]];
    for (const [nr, nc] of neighbors) {
      if (nr < 0 || nr >= GRID || nc < 0 || nc >= GRID) continue;
      const idx = nr * GRID + nc;
      if (seen[idx]) continue;
      if (frame[idx] !== target)   continue;
      seen[idx] = 1;
      queue.push([nr, nc]);
    }
  }
}

// ── Bresenham line ────────────────────────────────────────────
function bresenhamLine(r0, c0, r1, c1) {
  const cells = [];
  let dr = Math.abs(r1 - r0), dc = Math.abs(c1 - c0);
  let sr = r0 < r1 ? 1 : -1, sc = c0 < c1 ? 1 : -1;
  let err = (dc > dr ? dc : -dr) / 2;
  let r = r0, c = c0;
  while (true) {
    cells.push([r, c]);
    if (r === r1 && c === c1) break;
    const e2 = err;
    if (e2 > -dc) { err -= dr; c += sc; }
    if (e2 <  dr) { err += dc; r += sr; }
  }
  return cells;
}

// ── Rectangle outline ─────────────────────────────────────────
function rectCells(r0, c0, r1, c1) {
  const cells = [];
  const rMin = Math.min(r0,r1), rMax = Math.max(r0,r1);
  const cMin = Math.min(c0,c1), cMax = Math.max(c0,c1);
  for (let c = cMin; c <= cMax; c++) { cells.push([rMin, c]); cells.push([rMax, c]); }
  for (let r = rMin+1; r < rMax; r++) { cells.push([r, cMin]); cells.push([r, cMax]); }
  return cells;
}

// ── Apply cells to frame ──────────────────────────────────────
function applyCells(cells, color) {
  const packed = color ? packColor(color) : 0;
  cells.forEach(([r, c]) => {
    if (r >= 0 && r < GRID && c >= 0 && c < GRID)
      frames[activeFrame][r * GRID + c] = packed;
  });
}

// ══════════════════════════════════════════════════════════════
// Mouse events
// ══════════════════════════════════════════════════════════════
function cellFromEvent(e) {
  const rect = mainCanvas.getBoundingClientRect();
  const cs   = cellSize();
  const c = Math.floor((e.clientX - rect.left)  / cs);
  const r = Math.floor((e.clientY - rect.top)   / cs);
  return { r, c };
}

function onDown(e) {
  const {r, c} = cellFromEvent(e);
  if (r < 0 || r >= GRID || c < 0 || c >= GRID) return;

  const color = e.button === 2 ? secondaryColor : primaryColor;

  if (activeTool === 'eyedropper') {
    const packed = frames[activeFrame][r * GRID + c];
    if (packed) { setPrimaryColor(unpackColor(packed)); }
    return;
  }
  if (activeTool === 'fill') {
    snapshot();
    floodFill(r, c, color);
    renderMain();
    renderFrameThumbs();
    countDrawnPixels();
    return;
  }
  if (activeTool === 'line' || activeTool === 'rect') {
    previewGrid = frames[activeFrame].slice();
    lineStart   = {r, c};
    isDrawing   = true;
    return;
  }

  snapshot();
  isDrawing = true;
  lastCell  = null;
  strokeAt(r, c, color);
}

function onMove(e) {
  const {r, c} = cellFromEvent(e);
  updateInfo(r, c);

  if (!isDrawing) return;
  const color = (e.buttons & 2) ? secondaryColor : primaryColor;

  if ((activeTool === 'line' || activeTool === 'rect') && lineStart) {
    // Restore pre-stroke state then draw preview on overlay
    frames[activeFrame].set(previewGrid);
    const cells = activeTool === 'line'
      ? bresenhamLine(lineStart.r, lineStart.c, r, c)
      : rectCells(lineStart.r, lineStart.c, r, c);
    renderMain();
    renderOverlay(cells, color);
    return;
  }

  if (lastCell && lastCell.r === r && lastCell.c === c) return;
  lastCell = {r, c};

  if (activeTool === 'pencil' || activeTool === 'eraser') {
    paintAt(r, c, activeTool === 'eraser' ? null : color);
    renderMain();
    countDrawnPixels();
  }
}

function onUp(e) {
  if (!isDrawing) return;
  const {r, c} = cellFromEvent(e);
  const color = (e.button === 2) ? secondaryColor : primaryColor;

  if ((activeTool === 'line' || activeTool === 'rect') && lineStart) {
    snapshot();
    clearOverlay();
    const cells = activeTool === 'line'
      ? bresenhamLine(lineStart.r, lineStart.c, r, c)
      : rectCells(lineStart.r, lineStart.c, r, c);
    applyCells(cells, color);
    lineStart = null;
    renderMain();
    renderFrameThumbs();
    countDrawnPixels();
  }

  isDrawing = false;
  lastCell  = null;
  renderFrameThumbs();
}

function onLeave() {
  if (!isDrawing) return;
  if (activeTool === 'line' || activeTool === 'rect') return; // keep drawing
  isDrawing = false;
  lastCell  = null;
  renderFrameThumbs();
}

function strokeAt(r, c, color) {
  if (activeTool === 'pencil')  paintAt(r, c, color);
  if (activeTool === 'eraser')  paintAt(r, c, null);
  renderMain();
  countDrawnPixels();
}

// ══════════════════════════════════════════════════════════════
// Colors
// ══════════════════════════════════════════════════════════════
function setPrimaryColor(hex) {
  primaryColor = hex;
  document.getElementById('swatch-primary').style.background = hex;
  document.getElementById('color-picker').value = hex;
  addRecent(hex);
}

function setSecondaryColor(hex) {
  secondaryColor = hex;
  document.getElementById('swatch-secondary').style.background = hex;
}

function swapColors() {
  const tmp = primaryColor;
  setPrimaryColor(secondaryColor);
  setSecondaryColor(tmp);
}

function addRecent(hex) {
  recentColors = [hex, ...recentColors.filter(c => c !== hex)].slice(0, MAX_RECENT);
  buildRecent();
}

function buildRecent() {
  const el = document.getElementById('recent-colors');
  el.innerHTML = '';
  recentColors.forEach(hex => {
    const d = document.createElement('div');
    d.className   = 'recent-dot';
    d.style.background = hex;
    d.title = hex;
    d.onclick = () => setPrimaryColor(hex);
    el.appendChild(d);
  });
}

// ══════════════════════════════════════════════════════════════
// Grid toggle / clear
// ══════════════════════════════════════════════════════════════
function toggleGrid() {
  showGrid = !showGrid;
  document.getElementById('btn-grid').classList.toggle('active', showGrid);
  renderMain();
}

function clearCanvas() {
  if (!confirm('Limpar a tela do frame atual?')) return;
  snapshot();
  frames[activeFrame].fill(0);
  renderAll();
}

// ══════════════════════════════════════════════════════════════
// Zoom
// ══════════════════════════════════════════════════════════════
const ZOOM_LEVELS = [0.5, 1, 2, 4, 6, 8, 12, 16];

function changeZoom(dir) {
  const idx = ZOOM_LEVELS.indexOf(zoomLevel);
  const next = Math.max(0, Math.min(ZOOM_LEVELS.length - 1, idx + dir));
  zoomLevel = ZOOM_LEVELS[next];
  applyZoom();
}

function zoomFit() {
  const stage  = document.getElementById('stage');
  const avail  = Math.min(stage.clientWidth - 32, stage.clientHeight - 60);
  const ideal  = avail / GRID;
  // Pick largest ZOOM_LEVEL that fits
  let best = ZOOM_LEVELS[0];
  for (const z of ZOOM_LEVELS) {
    if (z * CELL <= ideal) best = z;
  }
  zoomLevel = best;
  applyZoom();
}

function applyZoom() {
  document.getElementById('zoom-lbl').textContent = `${Math.round(zoomLevel * 100)}%`;
  renderAll();
}

// ══════════════════════════════════════════════════════════════
// Export
// ══════════════════════════════════════════════════════════════
function exportPNG(scale) {
  const off = document.createElement('canvas');
  off.width  = GRID * scale;
  off.height = GRID * scale;
  const ctx  = off.getContext('2d');
  ctx.imageSmoothingEnabled = false;

  const frame = frames[activeFrame];
  for (let r = 0; r < GRID; r++) {
    for (let c = 0; c < GRID; c++) {
      const packed = frame[r * GRID + c];
      if (!packed) continue;
      ctx.fillStyle = unpackColor(packed);
      ctx.fillRect(c * scale, r * scale, scale, scale);
    }
  }

  const a   = document.createElement('a');
  a.download = `pixel-art-${GRID}x${GRID}-${scale}x.png`;
  a.href     = off.toDataURL('image/png');
  a.click();
}

function exportSVG() {
  const frame = frames[activeFrame];
  let rects   = '';
  for (let r = 0; r < GRID; r++) {
    for (let c = 0; c < GRID; c++) {
      const packed = frame[r * GRID + c];
      if (!packed) continue;
      rects += `<rect x="${c}" y="${r}" width="1" height="1" fill="${unpackColor(packed)}"/>`;
    }
  }
  const svg  = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${GRID} ${GRID}" shape-rendering="crispEdges">${rects}</svg>`;
  const blob = new Blob([svg], { type: 'image/svg+xml' });
  const a    = document.createElement('a');
  a.download = `pixel-art-${GRID}x${GRID}.svg`;
  a.href     = URL.createObjectURL(blob);
  a.click();
}

// ══════════════════════════════════════════════════════════════
// Info HUD
// ══════════════════════════════════════════════════════════════
function updateInfo(r, c) {
  if (r !== null && c !== null && r >= 0 && r < GRID && c >= 0 && c < GRID) {
    document.getElementById('inf-pos').textContent = `${c}, ${r}`;
    const packed = frames[activeFrame][r * GRID + c];
    document.getElementById('inf-color').textContent = packed ? unpackColor(packed) : '—';
  }
}

function countDrawnPixels() {
  let n = 0;
  const frame = frames[activeFrame];
  for (let i = 0; i < frame.length; i++) if (frame[i]) n++;
  document.getElementById('inf-drawn').textContent = n;
}

// ══════════════════════════════════════════════════════════════
// Color packing helpers (store as 0xAARRGGBB in Uint32)
// ══════════════════════════════════════════════════════════════
function packColor(hex) {
  // hex = '#rrggbb'
  const r = parseInt(hex.slice(1,3), 16);
  const g = parseInt(hex.slice(3,5), 16);
  const b = parseInt(hex.slice(5,7), 16);
  return (0xFF000000 | (r << 16) | (g << 8) | b) >>> 0;
}

function unpackColor(packed) {
  const r = (packed >> 16) & 0xFF;
  const g = (packed >>  8) & 0xFF;
  const b =  packed        & 0xFF;
  return `#${r.toString(16).padStart(2,'0')}${g.toString(16).padStart(2,'0')}${b.toString(16).padStart(2,'0')}`;
}

// ══════════════════════════════════════════════════════════════
// Keyboard shortcuts
// ══════════════════════════════════════════════════════════════
document.addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
  if (e.ctrlKey || e.metaKey) {
    if (e.key === 'z') { e.preventDefault(); undo(); }
    if (e.key === 'y') { e.preventDefault(); redo(); }
    return;
  }
  switch (e.key.toLowerCase()) {
    case 'p': setTool('pencil');     break;
    case 'e': setTool('eraser');     break;
    case 'b': setTool('fill');       break;
    case 'i': setTool('eyedropper'); break;
    case 'l': setTool('line');       break;
    case 'r': setTool('rect');       break;
    case 'g': toggleGrid();          break;
    case 'x': swapColors();          break;
    case '+': changeZoom(+1);        break;
    case '-': changeZoom(-1);        break;
    case '1': setBrush(1);           break;
    case '2': setBrush(2);           break;
    case '3': setBrush(3);           break;
  }
});

// ── Window resize ────────────────────────────────────────────
let resizeTO;
window.addEventListener('resize', () => {
  clearTimeout(resizeTO);
  resizeTO = setTimeout(zoomFit, 150);
});

// ══════════════════════════════════════════════════════════════
// Start
// ══════════════════════════════════════════════════════════════
init();
