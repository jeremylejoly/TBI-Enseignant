// Whiteboard Controller — whiteboard.js

// --- CONFIGURATION ---
const maxHistorySteps = 30;

// --- STATE VARIABLES ---
let activeTool = 'select'; // 'pen', 'highlighter', 'eraser', 'text', 'shape', 'select'
let strokeColor = '#1e293b'; // Default slate
let strokeWidth = 1;
let eraserSize = parseInt(localStorage.getItem('tbi_eraser_size'), 10) || 15;
let shapeType = 'line'; // 'line', 'arrow', 'rect', 'circle'

// Configurations individuelles des outils
const toolConfigs = {
    pen1: { color: '#1e293b', width: 2 },         // Stylo Noir (Fin 2px par défaut)
    pen2: { color: '#3b82f6', width: 2 },         // Stylo Bleu (Fin 2px par défaut)
    pen3: { color: '#ef4444', width: 2 },         // Stylo Rouge (Fin 2px par défaut)
    highlighter: { color: '#eab308', width: 4.5 }, // Fluo Jaune (Fin 4.5px par défaut)
    line: { color: '#1e293b', width: 2 },           // Règle
    line2: { color: '#1e293b', width: 2 }           // Règle n°2 (copie de la première)
};
let activePen = 'pen1';

// Formes & Remplissage
let fillShapes = false;
let shapeToolSource = 'shape'; // 'shape' (menu Formes) ou 'line' (Règle)
let lastShapeType = localStorage.getItem('tbi_last_shape') || 'rect';
const SHAPE_CONFIG_DEFAULTS = { color: '#1e293b', width: 3, fillColor: null, fillOpacity: 0.35 };
const shapeConfig = (() => {
    try {
        return Object.assign({}, SHAPE_CONFIG_DEFAULTS, JSON.parse(localStorage.getItem('tbi_shape_config') || '{}'));
    } catch (err) {
        return Object.assign({}, SHAPE_CONFIG_DEFAULTS);
    }
})();

// Ciseaux : 'rect' (rectangle), 'polygon' (segments reliés), 'lasso' (main levée)
let scissorsMode = localStorage.getItem('tbi_scissors_mode') || 'rect';

// Tracé point par point en cours (polygone libre ou découpe par segments)
let polyDraft = null; // { kind: 'shape' | 'scissors', points: [], hover: {x,y}, dragging: bool }

// Pointeur Laser transitoire
let laserStrokes = [];
let isDrawingLaser = false;
let activeLaserStroke = null;
let laserAnimFrame = null;

// Redimensionnement
let isResizing = false;
let resizeHandleIndex = -1;
let dragStartStrokeBox = null;

// Drawing/Interaction states
let isDrawing = false;
let startX = 0;
let startY = 0;
let currentDrawingElement = null;

// Selection states
let selectedElement = null;
let isDraggingElement = false;
let dragStartX = 0;
let dragStartY = 0;
let dragStartElementCopy = null;

// Movable Images states
let selectedImage = null;
let isDraggingImage = false;
let isResizingImage = false;
let activeImageResizeHandle = null; // 'nw', 'ne', 'sw', 'se'
let imageDragStartX = 0;
let imageDragStartY = 0;
let startImageX = 0;
let startImageY = 0;
let startImageW = 0;
let startImageH = 0;
let startImageRatio = 1;

// Zoom states
let zoomScale = 1.0;

// Textbox formatting states
let activeEditingTextbox = null;
let textboxBlurTimeout = null;

// Tabs management
let boardTabs = []; // Array of Tab objects
let activeTabId = null; // ID of active Tab

// Render task reference for PDF.js to avoid concurrent render collisions
let activeRenderTask = null;
let pdfRenderGeneration = 0;

// Certains systèmes (clé USB, dossiers cloud, TBI Windows) ne renseignent pas file.type :
// on se rabat alors sur l'extension du fichier.
function isPdfFile(file) {
    if (!file) return false;
    const t = (file.type || '').toLowerCase();
    return t === 'application/pdf' || t === 'application/x-pdf' || /\.pdf$/i.test(file.name || '');
}

// Petit message temporaire en bas de l'écran (suivi de l'import des documents)
function showImportToast(message, isError) {
    let toast = document.getElementById('tbi-import-toast');
    if (!toast) {
        toast = document.createElement('div');
        toast.id = 'tbi-import-toast';
        toast.style.cssText = 'position:fixed;left:50%;bottom:110px;transform:translateX(-50%);z-index:99999;padding:12px 20px;border:3px solid #111;border-radius:14px;font:600 15px system-ui,sans-serif;box-shadow:4px 4px 0 #000;max-width:80vw;white-space:pre-line;pointer-events:none';
        document.body.appendChild(toast);
    }
    toast.style.background = isError ? '#fee2e2' : '#fff';
    toast.style.color = isError ? '#991b1b' : '#111';
    toast.textContent = message;
    toast.style.display = 'block';
    clearTimeout(toast._hideTimer);
    toast._hideTimer = setTimeout(() => { toast.style.display = 'none'; }, isError ? 15000 : 4000);
}
let isThumbnailsPanelOpen = false;

// Compass states
let activeCompassStroke = null;
let lastCompassTime = 0;

// --- INITIALIZATION ---
window.addEventListener('DOMContentLoaded', () => {
    const drawingCanvas = document.getElementById('drawing-canvas');
    if (!drawingCanvas) return;
    
    // Set up pointer listeners for drawing
    drawingCanvas.addEventListener('pointerdown', handlePointerDown);
    drawingCanvas.addEventListener('pointermove', handlePointerMove);
    drawingCanvas.addEventListener('pointerup', handlePointerUp);
    drawingCanvas.addEventListener('pointercancel', handlePointerUp);
    
    // Initialize eraser cursor element
    initEraserCursor();
    
    // Hide eraser preview when leaving the canvas
    drawingCanvas.addEventListener('pointerleave', () => {
        const preview = document.getElementById('eraser-cursor-preview');
        if (preview) {
            preview.style.display = 'none';
        }
    });
    
    // Set up window resize listener
    window.addEventListener('resize', resizeCanvas);
    
    // Gestion du Drag & Drop de fichiers (PDF / Images) sur le viewport du tableau blanc
    const viewport = document.getElementById('whiteboard-viewport');
    if (viewport) {
        viewport.addEventListener('dragover', (e) => {
            e.preventDefault();
            e.stopPropagation();
            viewport.classList.add('drag-over-active');
        });
        
        viewport.addEventListener('dragenter', (e) => {
            e.preventDefault();
            e.stopPropagation();
            viewport.classList.add('drag-over-active');
        });
        
        viewport.addEventListener('dragleave', (e) => {
            e.preventDefault();
            e.stopPropagation();
            viewport.classList.remove('drag-over-active');
        });
        
        viewport.addEventListener('drop', (e) => {
            e.preventDefault();
            e.stopPropagation();
            viewport.classList.remove('drag-over-active');
            
            if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                const file = e.dataTransfer.files[0];
                if (isPdfFile(file)) {
                    importPdfFile(file);
                } else if (file.type.startsWith('image/')) {
                    // Positionnement exact au point de dépôt
                    const rect = viewport.getBoundingClientRect();
                    const dropX = (viewport.scrollLeft + (e.clientX - rect.left)) / zoomScale;
                    const dropY = (viewport.scrollTop + (e.clientY - rect.top)) / zoomScale;
                    
                    const reader = new FileReader();
                    reader.onload = function(evt) {
                        const src = evt.target.result;
                        const img = new Image();
                        img.onload = function() {
                            let displayW = img.width;
                            let displayH = img.height;
                            const maxW = (viewport.clientWidth * 0.8) / zoomScale;
                            const maxH = (viewport.clientHeight * 0.8) / zoomScale;
                            if (displayW > maxW || displayH > maxH) {
                                const ratio = Math.min(maxW / displayW, maxH / displayH);
                                displayW = Math.round(displayW * ratio);
                                displayH = Math.round(displayH * ratio);
                            }
                            const finalX = Math.max(0, dropX - displayW / 2);
                            const finalY = Math.max(0, dropY - displayH / 2);
                            createMovableImage(finalX, finalY, displayW, displayH, src);
                            saveActiveTabTextboxes();
                            setWhiteboardTool('select');
                            const allImgs = document.querySelectorAll('.movable-image-box');
                            if (allImgs.length > 0) {
                                selectImageElement(allImgs[allImgs.length - 1]);
                            }
                        };
                        img.src = src;
                    };
                    reader.readAsDataURL(file);
                } else {
                    alert("Seuls les fichiers PDF et les images (PNG, JPG, GIF, WebP) sont supportés.");
                }
            }
        });
    }
    
    // Écouteurs de clics pour le modal d'importation d'image
    const btnNewTab = document.getElementById('img-modal-new-tab-btn');
    const btnBg = document.getElementById('img-modal-bg-btn');
    const btnMove = document.getElementById('img-modal-move-btn');
    const btnCancel = document.getElementById('img-modal-cancel-btn');
    
    if (btnNewTab) btnNewTab.addEventListener('click', () => {
        if (pendingImageFile) loadImageAsNewTab(pendingImageFile);
        closeImageImportModal();
    });
    if (btnBg) btnBg.addEventListener('click', () => {
        if (pendingImageFile) loadImageAsBackground(pendingImageFile);
        closeImageImportModal();
    });
    if (btnMove) btnMove.addEventListener('click', () => {
        if (pendingImageFile) loadImageAsMovable(pendingImageFile);
        closeImageImportModal();
    });
    if (btnCancel) btnCancel.addEventListener('click', closeImageImportModal);
    
    // Écouteur global pour le copier-coller (texte et images)
    window.addEventListener('paste', handleGlobalPaste);
    
    // Cmd + Shift + R (ou Ctrl + Shift + R) : remise à zéro complète du tableau
    window.addEventListener('keydown', (e) => {
        if ((e.metaKey || e.ctrlKey) && e.shiftKey && (e.key === 'r' || e.key === 'R' || e.code === 'KeyR')) {
            e.preventDefault();
            e.stopPropagation();
            resetWhiteboardCompletely();
        }
    }, true);
    
    // Key listener for deleting selected vector elements or selected images
    window.addEventListener('keydown', (e) => {
        if ((e.key === 'Delete' || e.key === 'Backspace') && activeTool === 'select') {
            if (document.activeElement && (
                document.activeElement.contentEditable === 'true' || 
                document.activeElement.tagName === 'INPUT' || 
                document.activeElement.tagName === 'TEXTAREA'
            )) {
                return;
            }
            if (selectedImage) {
                deleteSelectedImage();
                return;
            }
            if (selectedElement) {
                deleteElement(selectedElement);
                selectedElement = null;
                redrawDrawingCanvas();
                debouncedSaveWhiteboard();
            }
        }
    });
    
    // Click outside to close burger menu automatically
    window.addEventListener('click', (e) => {
        const menu = document.getElementById('burger-popup-menu');
        const btn = document.getElementById('burger-menu-btn');
        if (menu && btn && !menu.contains(e.target) && !btn.contains(e.target)) {
            menu.classList.add('hidden');
        }
    });
    
    // --- GESTION DU ZOOM ET PINCH-TO-ZOOM ---
    if (viewport) {
        // Bloquer le zoom de pincement global du navigateur
        document.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false });
        document.addEventListener('gesturechange', (e) => e.preventDefault(), { passive: false });
        
        // Bloquer le zoom molette global (Ctrl + Molette)
        document.addEventListener('wheel', (e) => {
            if (e.ctrlKey) {
                e.preventDefault();
            }
        }, { passive: false });

        // Zoom molette sur le viewport uniquement (centré sur le curseur)
        viewport.addEventListener('wheel', (e) => {
            if (e.ctrlKey) {
                e.preventDefault();
                // Facteur de zoom progressif et fluide
                const factor = 1 - e.deltaY * 0.0025;
                const newScale = zoomScale * factor;
                
                const rect = viewport.getBoundingClientRect();
                const viewportX = e.clientX - rect.left;
                const viewportY = e.clientY - rect.top;
                
                applyZoom(newScale, viewportX, viewportY);
            }
        }, { passive: false });

        // Zoom pincement tactile sur le viewport uniquement (centré sur le milieu des doigts)
        let touchStartDist = 0;
        let touchStartZoom = 1.0;
        
        viewport.addEventListener('touchstart', (e) => {
            if (e.touches.length === 2) {
                e.preventDefault();
                const dx = e.touches[0].clientX - e.touches[1].clientX;
                const dy = e.touches[0].clientY - e.touches[1].clientY;
                touchStartDist = Math.hypot(dx, dy);
                touchStartZoom = zoomScale;
            }
        }, { passive: false });

        viewport.addEventListener('touchmove', (e) => {
            if (e.touches.length === 2) {
                e.preventDefault();
                const dx = e.touches[0].clientX - e.touches[1].clientX;
                const dy = e.touches[0].clientY - e.touches[1].clientY;
                const dist = Math.hypot(dx, dy);
                if (touchStartDist > 0) {
                    const factor = dist / touchStartDist;
                    const newScale = touchStartZoom * factor;
                    
                    const rect = viewport.getBoundingClientRect();
                    const touch0X = e.touches[0].clientX - rect.left;
                    const touch0Y = e.touches[0].clientY - rect.top;
                    const touch1X = e.touches[1].clientX - rect.left;
                    const touch1Y = e.touches[1].clientY - rect.top;
                    const viewportX = (touch0X + touch1X) / 2;
                    const viewportY = (touch0Y + touch1Y) / 2;
                    
                    applyZoom(newScale, viewportX, viewportY);
                }
            }
        }, { passive: false });
    }
    
    // Initialize palette dots selection
    updatePaletteSelection();
    
    // Load persisted tabs or create first default tab
    const hasLoaded = loadWhiteboardState();
    if (!hasLoaded || boardTabs.length === 0) {
        // Aucun onglet sauvegardé : les fichiers restés en mémoire (PDF, images) ne servent plus à rien
        TbiFileStore.clearAll();
        addNewBlankTab();
    } else {
        renderTabsUI();
        renderCurrentPage();
        const activeTab = getActiveTab();
        if (activeTab && typeof window.syncWidgetStatesForTab === 'function') {
            window.syncWidgetStatesForTab(activeTab);
        }
        // Asynchronously restore PDF documents and images from IndexedDB
        restoreAllTabFiles().then(() => {
            renderTabsUI();
            renderCurrentPage();
            if (isThumbnailsPanelOpen) {
                renderThumbnails();
            }
        });
    }
    
    // Set default active tool visually and logically
    setWhiteboardTool('select');
    
    // Auto-save on page exit / unload
    window.addEventListener('beforeunload', saveWhiteboardState);
    
    // Perform initial canvas sizing
    setTimeout(resizeCanvas, 200);
});

// Configure canvas context properties
function setupDrawingContext(ctx) {
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
}

function resizeCanvas() {
    const container = document.getElementById('whiteboard-viewport');
    if (!container) return;
    
    // Original viewport dimensions
    const viewportW = container.clientWidth;
    const viewportH = container.clientHeight;
    
    const w = viewportW * zoomScale;
    const h = viewportH * zoomScale;
    const dpr = window.devicePixelRatio || 1;
    
    // Size the container wrapping all boards
    const boardContainer = document.getElementById('board-container');
    if (boardContainer) {
        boardContainer.style.width = w + 'px';
        boardContainer.style.height = h + 'px';
    }
    
    // Size the widgets container to prevent clipping when zoomed
    const widgetsContainer = document.getElementById('widgets-container');
    if (widgetsContainer) {
        widgetsContainer.style.width = w + 'px';
        widgetsContainer.style.height = h + 'px';
    }
    
    // Resize drawing canvas (physical pixel size)
    const drawingCanvas = document.getElementById('drawing-canvas');
    if (drawingCanvas) {
        const drawingCtx = drawingCanvas.getContext('2d');
        drawingCanvas.width = w * dpr;
        drawingCanvas.height = h * dpr;
        drawingCanvas.style.width = w + 'px';
        drawingCanvas.style.height = h + 'px';
        
        drawingCtx.setTransform(1, 0, 0, 1, 0, 0);
        // Scale context by dpr AND zoomScale so we draw in original 1x coordinate space
        drawingCtx.scale(dpr * zoomScale, dpr * zoomScale);
    }
    
    // Resize background canvas (physical pixel size)
    const bgCanvas = document.getElementById('bg-canvas');
    if (bgCanvas) {
        const bgCtx = bgCanvas.getContext('2d');
        bgCanvas.width = w * dpr;
        bgCanvas.height = h * dpr;
        bgCanvas.style.width = w + 'px';
        bgCanvas.style.height = h + 'px';
        
        bgCtx.setTransform(1, 0, 0, 1, 0, 0);
    }
    
    // Re-render whiteboard page contents
    renderCurrentPage();
}

// --- ZOOM CONTROLLER ---
function zoomIn() {
    if (zoomScale >= 4.0) return;
    const viewport = document.getElementById('whiteboard-viewport');
    if (viewport) {
        const viewportX = viewport.clientWidth / 2;
        const viewportY = viewport.clientHeight / 2;
        applyZoom(zoomScale + 0.1, viewportX, viewportY);
    } else {
        zoomScale = parseFloat((zoomScale + 0.1).toFixed(1));
        updateZoomUI();
    }
}

function zoomOut() {
    if (zoomScale <= 0.5) return;
    const viewport = document.getElementById('whiteboard-viewport');
    if (viewport) {
        const viewportX = viewport.clientWidth / 2;
        const viewportY = viewport.clientHeight / 2;
        applyZoom(zoomScale - 0.1, viewportX, viewportY);
    } else {
        zoomScale = parseFloat((zoomScale - 0.1).toFixed(1));
        updateZoomUI();
    }
}

function updateZoomUI() {
    const text = document.getElementById('zoom-level-text');
    if (text) {
        text.textContent = `${Math.round(zoomScale * 100)}%`;
    }
    resizeCanvas();
}

// --- INDEXEDDB STORAGE FOR LARGE PDF & IMAGE FILES ---
const TbiFileStore = {
    dbPromise: null,
    getDB() {
        if (this.dbPromise) return this.dbPromise;
        this.dbPromise = new Promise((resolve) => {
            if (!window.indexedDB) {
                console.warn("[TbiFileStore] IndexedDB not supported in this environment");
                resolve(null);
                return;
            }
            if (navigator.storage && navigator.storage.persist) {
                navigator.storage.persist().catch(() => {});
            }
            const request = indexedDB.open('tbi_whiteboard_storage', 1);
            request.onupgradeneeded = (e) => {
                const db = e.target.result;
                if (!db.objectStoreNames.contains('files')) {
                    db.createObjectStore('files', { keyPath: 'id' });
                }
            };
            request.onsuccess = (e) => resolve(e.target.result);
            request.onerror = (e) => {
                console.error("[TbiFileStore] IndexedDB open error:", e);
                resolve(null);
            };
        });
        return this.dbPromise;
    },
    async setFile(id, fileData) {
        try {
            const db = await this.getDB();
            if (!db) return false;
            return new Promise((resolve) => {
                const tx = db.transaction('files', 'readwrite');
                const store = tx.objectStore('files');
                tx.oncomplete = () => resolve(true);
                tx.onerror = (e) => {
                    console.warn("[TbiFileStore] setFile transaction error:", e);
                    resolve(false);
                };
                try {
                    store.put({ id, ...fileData });
                } catch (putErr) {
                    console.warn("[TbiFileStore] put error:", putErr);
                    resolve(false);
                }
            });
        } catch (err) {
            console.warn("[TbiFileStore] setFile exception:", err);
            return false;
        }
    },
    async getFile(id) {
        try {
            const db = await this.getDB();
            if (!db) return null;
            return new Promise((resolve) => {
                const tx = db.transaction('files', 'readonly');
                const store = tx.objectStore('files');
                const req = store.get(id);
                req.onsuccess = () => resolve(req.result || null);
                req.onerror = () => resolve(null);
            });
        } catch (err) {
            console.warn("[TbiFileStore] getFile exception:", err);
            return null;
        }
    },
    async clearAll() {
        try {
            const db = await this.getDB();
            if (!db) return false;
            return new Promise((resolve) => {
                const tx = db.transaction('files', 'readwrite');
                tx.oncomplete = () => resolve(true);
                tx.onerror = () => resolve(false);
                tx.objectStore('files').clear();
            });
        } catch (err) {
            return false;
        }
    },
    async deleteFile(id) {
        try {
            const db = await this.getDB();
            if (!db) return false;
            return new Promise((resolve) => {
                const tx = db.transaction('files', 'readwrite');
                const store = tx.objectStore('files');
                tx.oncomplete = () => resolve(true);
                tx.onerror = () => resolve(false);
                store.delete(id);
            });
        } catch (err) {
            return false;
        }
    }
};

async function restoreAllTabFiles() {
    if (!boardTabs || boardTabs.length === 0) return;
    
    let activeTabNeedsRender = false;
    
    for (const tab of boardTabs) {
        if (tab.type === 'pdf' && !tab.pdfDoc) {
            try {
                const record = await TbiFileStore.getFile(tab.id);
                if (record && record.buffer) {
                    if (typeof pdfjsLib !== 'undefined') {
                        pdfjsLib.GlobalWorkerOptions.workerSrc = 'pdf.worker.min.js';
                        const pdf = await pdfjsLib.getDocument(new Uint8Array(record.buffer)).promise;
                        tab.pdfDoc = pdf;
                        tab.totalPages = pdf.numPages;
                        if (tab.id === activeTabId) {
                            activeTabNeedsRender = true;
                        }
                    }
                }
            } catch (err) {
                console.error("[Whiteboard] Error restoring PDF for tab", tab.id, err);
            }
        }
        
        // Restore background images if any
        if (tab.pages) {
            for (const pNum of Object.keys(tab.pages)) {
                const pageData = tab.pages[pNum];
                if (!pageData.bgImage) {
                    const bgRecord = (await TbiFileStore.getFile(`${tab.id}_page_${pNum}_bg`)) || 
                                     (pNum == 1 ? await TbiFileStore.getFile(tab.id) : null);
                    if (bgRecord && (bgRecord.dataUrl || bgRecord.buffer)) {
                        const img = new Image();
                        const src = bgRecord.dataUrl || (bgRecord.buffer ? URL.createObjectURL(new Blob([bgRecord.buffer])) : null);
                        if (src) {
                            await new Promise((res) => {
                                img.onload = () => {
                                    pageData.bgImage = img;
                                    if (tab.id === activeTabId && tab.currentPage == pNum) {
                                        activeTabNeedsRender = true;
                                    }
                                    res();
                                };
                                img.onerror = () => res();
                                img.src = src;
                            });
                        }
                    }
                }
                
                // Restore movable images from IndexedDB if stored with imageId
                if (pageData.textboxes) {
                    for (const tb of pageData.textboxes) {
                        if (tb.type === 'image' && (!tb.src || tb.src.length === 0) && tb.imageId) {
                            try {
                                const imgRecord = await TbiFileStore.getFile(tb.imageId);
                                if (imgRecord && imgRecord.dataUrl) {
                                    tb.src = imgRecord.dataUrl;
                                    if (tab.id === activeTabId && tab.currentPage == pNum) {
                                        const domBox = document.querySelector(`.movable-image-box[data-image-id="${tb.imageId}"]`);
                                        if (domBox) {
                                            domBox.dataset.src = tb.src;
                                            const imgEl = domBox.querySelector('img');
                                            if (imgEl) imgEl.src = tb.src;
                                        }
                                    }
                                }
                            } catch (e) {
                                console.warn("[Whiteboard] Error restoring movable image:", tb.imageId, e);
                            }
                        }
                    }
                }
            }
        }
    }
    
    if (activeTabNeedsRender) {
        renderTabsUI();
        renderCurrentPage();
        if (isThumbnailsPanelOpen) {
            renderThumbnails();
        }
    }
}

// --- AUTO-SAVE & PERSISTENCE ---
let saveWhiteboardTimeout = null;

// Remise à zéro : ferme tous les onglets, efface PDF/images en mémoire et recharge sur un tableau vierge
let isResettingWhiteboard = false;
async function resetWhiteboardCompletely() {
    if (isResettingWhiteboard) return;
    isResettingWhiteboard = true;
    if (saveWhiteboardTimeout) clearTimeout(saveWhiteboardTimeout);
    try {
        localStorage.removeItem('tbi_whiteboard_tabs');
        localStorage.removeItem('tbi_whiteboard_active_tab');
    } catch (e) {}
    await Promise.race([
        TbiFileStore.clearAll(),
        new Promise(r => setTimeout(r, 1500))
    ]);
    location.reload();
}
window.resetWhiteboardCompletely = resetWhiteboardCompletely;

function saveWhiteboardState() {
    if (isResettingWhiteboard) return;
    saveActiveTabTextboxes();
    const currentTab = getActiveTab();
    if (currentTab && typeof window.saveWidgetStatesForTab === 'function') {
        window.saveWidgetStatesForTab(currentTab);
    }
    
    if (!boardTabs || boardTabs.length === 0) return;

    try {
        const sanitizedTabs = boardTabs.map(tab => {
            const pagesCopy = {};
            if (tab.pages) {
                Object.keys(tab.pages).forEach(pNum => {
                    const p = tab.pages[pNum];
                    // Clean textboxes: store large base64 images in IndexedDB instead of localStorage
                    const cleanTextboxes = (p.textboxes || []).map(tb => {
                        if (tb.type === 'image') {
                            if (tb.src && tb.src.length > 20000) {
                                const imgId = tb.imageId || `movable_img_${tab.id}_p${pNum}_${Date.now()}`;
                                TbiFileStore.setFile(imgId, { dataUrl: tb.src });
                                return {
                                    type: 'image',
                                    imageId: imgId,
                                    src: '', // Keep localStorage lightweight and instant
                                    x: tb.x,
                                    y: tb.y,
                                    w: tb.w,
                                    h: tb.h
                                };
                            }
                        }
                        return tb;
                    });

                    pagesCopy[pNum] = {
                        elements: p.elements || [],
                        textboxes: cleanTextboxes,
                        backgroundType: p.backgroundType || 'blank',
                        rotation: p.rotation || 0,
                        pdfScale: p.pdfScale !== undefined ? p.pdfScale : null,
                        pdfXOffset: p.pdfXOffset !== undefined ? p.pdfXOffset : null,
                        pdfYOffset: p.pdfYOffset !== undefined ? p.pdfYOffset : null,
                        imgScale: p.imgScale !== undefined ? p.imgScale : null,
                        imgXOffset: p.imgXOffset !== undefined ? p.imgXOffset : null,
                        imgYOffset: p.imgYOffset !== undefined ? p.imgYOffset : null,
                        undoStack: [],
                        redoStack: []
                    };
                });
            }
            
            return {
                id: tab.id,
                name: tab.name,
                type: tab.type,
                currentPage: tab.currentPage || 1,
                totalPages: tab.totalPages || 1,
                widgetStates: tab.widgetStates || null,
                pages: pagesCopy
            };
        });
        
        localStorage.setItem('tbi_whiteboard_tabs', JSON.stringify(sanitizedTabs));
        if (activeTabId) {
            localStorage.setItem('tbi_whiteboard_active_tab', activeTabId);
        }
    } catch (err) {
        console.warn("[Whiteboard] Storage quota warning, saving lightweight fallback:", err);
        try {
            const lightweightTabs = boardTabs.map(tab => {
                const pagesCopy = {};
                if (tab.pages) {
                    Object.keys(tab.pages).forEach(pNum => {
                        const p = tab.pages[pNum];
                        pagesCopy[pNum] = {
                            elements: p.elements || [],
                            textboxes: (p.textboxes || []).filter(tb => tb.type !== 'image' || (tb.src && tb.src.length < 20000)),
                            backgroundType: p.backgroundType || 'blank',
                            rotation: p.rotation || 0,
                            pdfScale: p.pdfScale !== undefined ? p.pdfScale : null,
                            pdfXOffset: p.pdfXOffset !== undefined ? p.pdfXOffset : null,
                            pdfYOffset: p.pdfYOffset !== undefined ? p.pdfYOffset : null,
                            imgScale: p.imgScale !== undefined ? p.imgScale : null,
                            imgXOffset: p.imgXOffset !== undefined ? p.imgXOffset : null,
                            imgYOffset: p.imgYOffset !== undefined ? p.imgYOffset : null,
                            undoStack: [],
                            redoStack: []
                        };
                    });
                }
                return {
                    id: tab.id,
                    name: tab.name,
                    type: tab.type,
                    currentPage: tab.currentPage || 1,
                    totalPages: tab.totalPages || 1,
                    widgetStates: tab.widgetStates || null,
                    pages: pagesCopy
                };
            });
            localStorage.setItem('tbi_whiteboard_tabs', JSON.stringify(lightweightTabs));
            if (activeTabId) {
                localStorage.setItem('tbi_whiteboard_active_tab', activeTabId);
            }
        } catch (innerErr) {
            console.error("[Whiteboard] Failed to save whiteboard state:", innerErr);
        }
    }
}

function debouncedSaveWhiteboard(delay = 1200) {
    if (saveWhiteboardTimeout) clearTimeout(saveWhiteboardTimeout);
    saveWhiteboardTimeout = setTimeout(() => {
        if ('requestIdleCallback' in window) {
            window.requestIdleCallback(() => saveWhiteboardState(), { timeout: 1000 });
        } else {
            saveWhiteboardState();
        }
    }, delay);
}
window.debouncedSaveWhiteboard = debouncedSaveWhiteboard;
window.saveWhiteboardState = saveWhiteboardState;

function loadWhiteboardState() {
    const raw = localStorage.getItem('tbi_whiteboard_tabs');
    const savedActiveId = localStorage.getItem('tbi_whiteboard_active_tab');
    
    if (raw) {
        try {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed) && parsed.length > 0) {
                boardTabs = parsed.map(tab => {
                    tab.pdfDoc = null;
                    if (!tab.pages || Object.keys(tab.pages).length === 0) {
                        tab.pages = {
                            1: { elements: [], textboxes: [], backgroundType: 'blank', rotation: 0, undoStack: [], redoStack: [] }
                        };
                        tab.totalPages = 1;
                        tab.currentPage = 1;
                    } else {
                        Object.keys(tab.pages).forEach(pNum => {
                            if (!tab.pages[pNum].undoStack) tab.pages[pNum].undoStack = [];
                            if (!tab.pages[pNum].redoStack) tab.pages[pNum].redoStack = [];
                            if (!tab.pages[pNum].elements) tab.pages[pNum].elements = [];
                            if (!tab.pages[pNum].textboxes) tab.pages[pNum].textboxes = [];
                            if (tab.pages[pNum].rotation === undefined) tab.pages[pNum].rotation = 0;
                        });
                    }
                    return tab;
                });
                
                if (savedActiveId && boardTabs.some(t => t.id === savedActiveId)) {
                    activeTabId = savedActiveId;
                } else {
                    activeTabId = boardTabs[0].id;
                }
                return true;
            }
        } catch (err) {
            console.warn("[Whiteboard] Error loading whiteboard state:", err);
        }
    }
    return false;
}

// --- TABS & STATE MANAGEMENT ---
function getActiveTab() {
    return boardTabs.find(t => t.id === activeTabId);
}

function addNewBlankTab(name) {
    saveActiveTabTextboxes();
    
    // Save widget states of current tab
    const currentTab = getActiveTab();
    if (currentTab && typeof window.saveWidgetStatesForTab === 'function') {
        window.saveWidgetStatesForTab(currentTab);
    }
    
    const tabId = 'tab-' + Date.now() + '-' + Math.floor(Math.random() * 1000);
    const tabName = name || `Tableau Blanc ${boardTabs.filter(t => t.type === 'whiteboard').length + 1}`;
    
    const newTab = {
        id: tabId,
        name: tabName,
        type: 'whiteboard',
        pdfDoc: null,
        currentPage: 1,
        totalPages: 1,
        pages: {
            1: {
                elements: [],
                textboxes: [],
                backgroundType: 'blank',
                undoStack: [],
                redoStack: []
            }
        }
    };
    
    boardTabs.push(newTab);
    activeTabId = tabId;
    selectedElement = null;
    zoomScale = 1.0; // Reset zoom when switching tabs
    updateZoomUI();
    
    // Restore widget states for the new tab (initially empty)
    if (typeof window.syncWidgetStatesForTab === 'function') {
        window.syncWidgetStatesForTab(newTab);
    }
    
    renderTabsUI();
    renderCurrentPage();
    
    if (isThumbnailsPanelOpen) {
        renderThumbnails();
    }
    
    debouncedSaveWhiteboard();
}

async function switchWhiteboardTab(tabId) {
    if (tabId === activeTabId) return;
    
    saveActiveTabTextboxes();
    
    // Save widget states of current tab
    const currentTab = getActiveTab();
    if (currentTab && typeof window.saveWidgetStatesForTab === 'function') {
        window.saveWidgetStatesForTab(currentTab);
    }
    
    activeTabId = tabId;
    selectedElement = null;
    zoomScale = 1.0; // Reset zoom
    updateZoomUI();
    
    // Restore widget states for the new tab
    const newTab = getActiveTab();
    if (newTab && typeof window.syncWidgetStatesForTab === 'function') {
        window.syncWidgetStatesForTab(newTab);
    }
    
    // Ensure PDF doc is loaded if missing
    if (newTab && newTab.type === 'pdf' && !newTab.pdfDoc) {
        try {
            const record = await TbiFileStore.getFile(newTab.id);
            if (record && record.buffer && typeof pdfjsLib !== 'undefined') {
                pdfjsLib.GlobalWorkerOptions.workerSrc = 'pdf.worker.min.js';
                const pdf = await pdfjsLib.getDocument(new Uint8Array(record.buffer)).promise;
                newTab.pdfDoc = pdf;
                newTab.totalPages = pdf.numPages;
            }
        } catch (err) {
            console.error("Error loading PDF on tab switch:", err);
        }
    }
    
    renderTabsUI();
    renderCurrentPage();
    
    if (isThumbnailsPanelOpen) {
        renderThumbnails();
    }
    
    debouncedSaveWhiteboard();
}

function closeTab(tabId, e) {
    if (e) e.stopPropagation();
    
    const index = boardTabs.findIndex(t => t.id === tabId);
    if (index === -1) return;
    
    if (boardTabs.length === 1) {
        alert("Impossible de fermer le dernier onglet. Vous devez garder au moins un tableau ouvert.");
        return;
    }
    
    if (confirm(`Voulez-vous fermer l'onglet "${boardTabs[index].name}" ? Ses modifications seront perdues.`)) {
        const closedTab = boardTabs[index];
        boardTabs.splice(index, 1);
        
        // Clean up from IndexedDB
        TbiFileStore.deleteFile(tabId);
        if (closedTab && closedTab.pages) {
            Object.keys(closedTab.pages).forEach(pNum => {
                TbiFileStore.deleteFile(`${tabId}_page_${pNum}_bg`);
            });
        }
        
        if (activeTabId === tabId) {
            const newActiveIndex = Math.min(index, boardTabs.length - 1);
            const nextTab = boardTabs[newActiveIndex];
            activeTabId = nextTab.id;
            selectedElement = null;
            zoomScale = 1.0;
            updateZoomUI();
            
            // Restore widget states for the new tab
            if (nextTab && typeof window.syncWidgetStatesForTab === 'function') {
                window.syncWidgetStatesForTab(nextTab);
            }
        }
        
        renderTabsUI();
        renderCurrentPage();
        
        if (isThumbnailsPanelOpen) {
            renderThumbnails();
        }
        
        saveWhiteboardState();
    }
}

function renderTabsUI() {
    const container = document.getElementById('tabs-container');
    if (!container) return;
    
    container.innerHTML = '';
    
    boardTabs.forEach(tab => {
        const tabEl = document.createElement('div');
        tabEl.className = `whiteboard-tab ${tab.id === activeTabId ? 'active' : ''}`;
        tabEl.setAttribute('draggable', 'true');
        
        tabEl.addEventListener('click', () => switchWhiteboardTab(tab.id));
        
        // --- DRAG & DROP REORDERING LISTENERS ---
        tabEl.addEventListener('dragstart', (e) => {
            e.dataTransfer.setData('text/plain', tab.id);
            tabEl.classList.add('opacity-50');
            e.dataTransfer.effectAllowed = 'move';
        });
        
        tabEl.addEventListener('dragover', (e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            
            const rect = tabEl.getBoundingClientRect();
            const midpoint = rect.left + rect.width / 2;
            
            if (e.clientX < midpoint) {
                tabEl.style.borderLeft = '4px solid #4f46e5';
                tabEl.style.borderRight = '';
            } else {
                tabEl.style.borderRight = '4px solid #4f46e5';
                tabEl.style.borderLeft = '';
            }
        });
        
        tabEl.addEventListener('dragleave', () => {
            tabEl.style.borderLeft = '';
            tabEl.style.borderRight = '';
        });
        
        tabEl.addEventListener('drop', (e) => {
            e.preventDefault();
            tabEl.style.borderLeft = '';
            tabEl.style.borderRight = '';
            
            const draggedId = e.dataTransfer.getData('text/plain');
            if (draggedId === tab.id) return;
            
            const draggedIndex = boardTabs.findIndex(t => t.id === draggedId);
            const targetIndex = boardTabs.findIndex(t => t.id === tab.id);
            
            if (draggedIndex !== -1 && targetIndex !== -1) {
                const [draggedTab] = boardTabs.splice(draggedIndex, 1);
                
                const rect = tabEl.getBoundingClientRect();
                const midpoint = rect.left + rect.width / 2;
                const insertIndex = e.clientX < midpoint ? targetIndex : targetIndex + 1;
                
                let finalInsertIndex = insertIndex;
                if (draggedIndex < targetIndex) {
                    if (e.clientX >= midpoint) {
                        finalInsertIndex = targetIndex;
                    } else {
                        finalInsertIndex = targetIndex - 1;
                    }
                }
                
                boardTabs.splice(finalInsertIndex, 0, draggedTab);
                
                renderTabsUI();
                saveActiveTabTextboxes();
            }
        });
        
        tabEl.addEventListener('dragend', () => {
            tabEl.classList.remove('opacity-50');
            document.querySelectorAll('.whiteboard-tab').forEach(el => {
                el.style.borderLeft = '';
                el.style.borderRight = '';
            });
        });
        
        const nameSpan = document.createElement('span');
        nameSpan.textContent = tab.name;
        tabEl.appendChild(nameSpan);
        
        const closeBtn = document.createElement('button');
        closeBtn.className = 'ml-2 hover:text-rose-500 rounded transition font-bold text-xs p-0.5 leading-none';
        closeBtn.innerHTML = '✕';
        closeBtn.title = 'Fermer cet onglet';
        closeBtn.addEventListener('click', (e) => closeTab(tab.id, e));
        
        tabEl.appendChild(closeBtn);
        container.appendChild(tabEl);
    });
}

// --- TEXTBOX & MOVABLE IMAGES SYNC ---
function saveActiveTabTextboxes() {
    const activeTab = getActiveTab();
    if (!activeTab) return;
    
    const pageNum = activeTab.currentPage;
    let pageData = activeTab.pages[pageNum];
    if (!pageData) {
        pageData = { 
            elements: [], 
            textboxes: [], 
            backgroundType: 'blank',
            undoStack: [],
            redoStack: []
        };
        activeTab.pages[pageNum] = pageData;
    }
    
    pageData.textboxes = collectTextboxItems(activeTab, pageNum);
    debouncedSaveWhiteboard();
}

// Lit l'état actuel des zones de texte, post-its et images (sans sauvegarder)
function collectTextboxItems(activeTab, pageNum) {
    const items = [];
    
    // 1. Collect all movable images
    document.querySelectorAll('.movable-image-box').forEach(el => {
        const src = el.dataset.src || '';
        let imageId = el.dataset.imageId || null;
        if (!imageId && src.length > 20000) {
            imageId = `movable_img_${activeTab.id}_p${pageNum}_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
            el.dataset.imageId = imageId;
            TbiFileStore.setFile(imageId, { dataUrl: src });
        }
        items.push({
            type: 'image',
            src: src,
            imageId: imageId,
            x: parseFloat(el.dataset.x) || 0,
            y: parseFloat(el.dataset.y) || 0,
            w: parseFloat(el.dataset.w) || 100,
            h: parseFloat(el.dataset.h) || 100
        });
    });
    
    // 2. Collect all textboxes and post-its
    document.querySelectorAll('.text-box:not(.movable-image-box)').forEach(el => {
        const textSpan = el.querySelector('.text-content-node');
        const text = textSpan ? textSpan.textContent : el.textContent.replace('✕', '').trim();
        items.push({
            type: 'text',
            text: text,
            x: parseFloat(el.dataset.x) || 0,
            y: parseFloat(el.dataset.y) || 0,
            fontSize: parseInt(el.dataset.fontSize) || 12,
            underline: el.dataset.underline === 'true',
            color: el.dataset.color || '#4f46e5',
            isPostIt: el.dataset.isPostIt === 'true',
            rotation: parseFloat(el.dataset.rotation) || 0,
            layout: 2
        });
    });
    
    return items;
}

function restoreActiveTabTextboxes() {
    const imagesLayer = document.getElementById('images-layer');
    const annotationsLayer = document.getElementById('annotations-layer');
    
    if (imagesLayer) imagesLayer.innerHTML = '';
    if (annotationsLayer) annotationsLayer.innerHTML = '';
    
    const activeTab = getActiveTab();
    if (!activeTab) return;
    
    const pageNum = activeTab.currentPage;
    const pageData = activeTab.pages[pageNum];
    if (pageData && pageData.textboxes) {
        pageData.textboxes.forEach(tb => {
            if (tb.type === 'image') {
                createMovableImage(tb.x, tb.y, tb.w, tb.h, tb.src, tb.imageId);
            } else {
                // Anciennes zones de texte (cadre large) : on décale pour que le texte reste exactement au même endroit
                if (tb.layout !== 2 && !tb.isPostIt) {
                    const fs = tb.fontSize || 12;
                    tb.x = (tb.x || 0) + 10;
                    tb.y = (tb.y || 0) + 6 + 0.15 * fs;
                    tb.layout = 2;
                }
                createTextbox(tb.x, tb.y, tb.text, tb.fontSize, tb.underline, tb.color, tb.isPostIt === true, tb.rotation || 0);
            }
        });
    }
}

// --- PAGE NAVIGATION ---
function prevPdfPage() {
    const tab = getActiveTab();
    if (!tab) return;
    if (tab.currentPage <= 1) return;
    
    saveActiveTabTextboxes();
    tab.currentPage--;
    selectedElement = null;
    
    renderCurrentPage();
}

function nextPdfPage() {
    const tab = getActiveTab();
    if (!tab) return;
    
    if (tab.currentPage >= tab.totalPages) {
        if (tab.type === 'whiteboard') {
            addWhiteboardPage();
        }
        return;
    }
    
    saveActiveTabTextboxes();
    tab.currentPage++;
    selectedElement = null;
    
    renderCurrentPage();
}

function addWhiteboardPage() {
    const tab = getActiveTab();
    if (!tab || tab.type !== 'whiteboard') return;
    
    saveActiveTabTextboxes();
    
    tab.totalPages++;
    tab.currentPage = tab.totalPages;
    
    tab.pages[tab.currentPage] = {
        elements: [],
        textboxes: [],
        backgroundType: tab.backgroundType || 'blank',
        undoStack: [],
        redoStack: []
    };
    
    selectedElement = null;
    
    renderCurrentPage();
    if (isThumbnailsPanelOpen) {
        renderThumbnails();
    }
}

function updatePageNavigationUI() {
    const tab = getActiveTab();
    if (!tab) return;
    
    // Bottom panel navigation
    const nav = document.getElementById('pdf-navigation-bottom');
    if (nav) {
        nav.classList.remove('hidden');
        nav.classList.add('flex');
    }
    
    const pageIndicator = document.getElementById('pdf-page-num-bottom');
    if (pageIndicator) {
        pageIndicator.textContent = `${tab.currentPage} / ${tab.totalPages}`;
    }
    
    // Add page button visibility
    const addPageBtn = document.getElementById('add-page-btn');
    if (addPageBtn) {
        if (tab.type === 'whiteboard') {
            addPageBtn.classList.remove('hidden');
        } else {
            addPageBtn.classList.add('hidden');
        }
    }
}

// --- RENDER PAGE LOGIC ---
function renderCurrentPage() {
    const tab = getActiveTab();
    if (!tab) return;
    
    const pageNum = tab.currentPage;
    let pageData = tab.pages[pageNum];
    if (!pageData) {
        pageData = {
            elements: [],
            textboxes: [],
            backgroundType: 'blank',
            rotation: 0,
            undoStack: [],
            redoStack: []
        };
        tab.pages[pageNum] = pageData;
    }
    
    // 1. Set Background style class on Viewport
    const viewport = document.getElementById('whiteboard-viewport');
    if (viewport) {
        viewport.classList.remove('board-bg-blank', 'board-bg-blackboard', 'board-bg-seyes', 'board-bg-grid', 'board-bg-music');
        viewport.classList.add(`board-bg-${pageData.backgroundType || 'blank'}`);
    }
    
    // Update background selection active buttons
    document.querySelectorAll('.bg-select-btn').forEach(btn => {
        if (btn.id === `bg-btn-${pageData.backgroundType || 'blank'}`) {
            btn.classList.add('active');
        } else {
            btn.classList.remove('active');
        }
    });
    
    // 2. Render background canvas (PDF or imported Image)
    const bgCanvas = document.getElementById('bg-canvas');
    let relinkBanner = document.getElementById('pdf-relink-banner');
    
    if (tab.type === 'pdf') {
        if (tab.pdfDoc) {
            if (relinkBanner) relinkBanner.remove();
            renderPdfPage();
        } else {
            if (bgCanvas) {
                const bgCtx = bgCanvas.getContext('2d');
                bgCtx.clearRect(0, 0, bgCanvas.width, bgCanvas.height);
            }
            if (!relinkBanner) {
                const viewport = document.getElementById('whiteboard-viewport');
                if (viewport) {
                    relinkBanner = document.createElement('div');
                    relinkBanner.id = 'pdf-relink-banner';
                    relinkBanner.className = 'absolute inset-0 flex flex-col items-center justify-center pointer-events-auto z-20 p-6 bg-slate-900/10 backdrop-blur-[2px] select-none';
                    const safeName = (tab.name || 'Document PDF').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
                    relinkBanner.innerHTML = `
                        <div class="bg-white border-2 border-neutral-800 shadow-[4px_4px_0_rgba(0,0,0,1)] rounded-2xl p-6 max-w-md text-center">
                            <div class="w-14 h-14 bg-red-100 text-red-600 rounded-2xl flex items-center justify-center mx-auto mb-3 text-2xl font-bold border-2 border-red-200">
                                📄
                            </div>
                            <h3 class="font-display font-black text-lg text-neutral-900 mb-1">${safeName}</h3>
                            <p class="text-xs text-neutral-600 mb-4 leading-relaxed">
                                Le document PDF d'origine n'est pas encore en mémoire locale. Cliquez ci-dessous pour le ré-associer : vos annotations, surlignages et notes seront conservés !
                            </p>
                            <label class="cursor-pointer inline-flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white font-display font-bold text-xs px-4 py-2.5 rounded-xl shadow-[2px_2px_0_rgba(0,0,0,1)] border-2 border-neutral-900 transition-all active:translate-x-0.5 active:translate-y-0.5">
                                <span>Recharger le fichier PDF</span>
                                <input type="file" accept="application/pdf" class="hidden" onchange="if (this.files && this.files[0]) { window.relinkPdfToActiveTab(this.files[0]); this.value = ''; }">
                            </label>
                        </div>
                    `;
                    viewport.appendChild(relinkBanner);
                }
            }
        }
    } else {
        if (relinkBanner) relinkBanner.remove();
        if (bgCanvas) {
            const bgCtx = bgCanvas.getContext('2d');
            bgCtx.clearRect(0, 0, bgCanvas.width, bgCanvas.height);
            if (pageData.bgImage) {
                renderImageToBg(pageData.bgImage);
            }
        }
    }
    
    // 3. Render vector elements on drawing-canvas
    const drawingCanvas = document.getElementById('drawing-canvas');
    if (drawingCanvas) {
        const ctx = drawingCanvas.getContext('2d');
        const dpr = window.devicePixelRatio || 1;
        
        ctx.clearRect(0, 0, drawingCanvas.width / dpr, drawingCanvas.height / dpr);
        
        pageData.elements.forEach(el => {
            drawVectorElement(ctx, el);
        });
        
        if (activeTool === 'select' && selectedElement) {
            drawSelectionHighlight(ctx, selectedElement);
        }
        
        // Rendu des traces de pointeur laser par-dessus tout
        if (typeof laserStrokes !== 'undefined' && laserStrokes.length > 0) {
            laserStrokes.forEach(stroke => {
                drawLaserStroke(ctx, stroke);
            });
        }
    }
    
    // 4. Restore DOM Textboxes
    restoreActiveTabTextboxes();
    
    // 5. Update bottom page nav
    updatePageNavigationUI();
    
    // 6. Highlight active thumbnail card
    if (isThumbnailsPanelOpen) {
        updateActiveThumbnailHighlight();
    }
    
    debouncedSaveWhiteboard();
}

// Redraw only the drawing canvas layer (used during drawing/moving for ultra-fast performance without DOM thrashing)
function redrawDrawingCanvas() {
    const tab = getActiveTab();
    if (!tab) return;
    const pageData = tab.pages[tab.currentPage];
    if (!pageData) return;
    
    const drawingCanvas = document.getElementById('drawing-canvas');
    if (!drawingCanvas) return;
    
    const ctx = drawingCanvas.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    
    ctx.clearRect(0, 0, drawingCanvas.width / dpr, drawingCanvas.height / dpr);
    
    if (pageData.elements) {
        pageData.elements.forEach(el => {
            drawVectorElement(ctx, el);
        });
    }
    
    if (activeTool === 'select' && selectedElement) {
        drawSelectionHighlight(ctx, selectedElement);
    }
    
    if (typeof laserStrokes !== 'undefined' && laserStrokes.length > 0) {
        laserStrokes.forEach(stroke => {
            drawLaserStroke(ctx, stroke);
        });
    }
}

// --- GÉOMÉTRIE DES FORMES ---
// Gabarits normalisés (u,v dans [0,1]) : la forme est inscrite dans le cadre (x1,y1)-(x2,y2)
const SHAPE_TEMPLATES = {
    rect: [[0, 0], [1, 0], [1, 1], [0, 1]],
    triangle: [[0.5, 0], [1, 1], [0, 1]],
    triangle_right: [[0, 0], [1, 1], [0, 1]],
    rhombus: [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]],
    parallelogram: [[0.3, 0], [1, 0], [0.7, 1], [0, 1]],
    trapezoid: [[0.25, 0], [0.75, 0], [1, 1], [0, 1]],
    trapezoid_right: [[0, 0], [0.6, 0], [1, 1], [0, 1]],
    kite: [[0.5, 0], [1, 0.33], [0.5, 1], [0, 0.33]]
};

function buildRegularTemplate(n, isStar) {
    const pts = [];
    const count = isStar ? n * 2 : n;
    const offset = (!isStar && n % 2 === 0) ? Math.PI / n : 0; // côté plat en haut pour les polygones pairs
    for (let i = 0; i < count; i++) {
        const a = -Math.PI / 2 + offset + (i * 2 * Math.PI) / count;
        const r = (isStar && i % 2 === 1) ? 0.382 : 1;
        pts.push([r * Math.cos(a), r * Math.sin(a)]);
    }
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const w = maxX - minX, h = maxY - minY;
    return { tpl: pts.map(p => [(p[0] - minX) / w, (p[1] - minY) / h]), ratio: h / w };
}

// Formes régulières : leurs proportions sont conservées pendant le tracé et l'agrandissement
const REGULAR_SHAPES = {
    square: { tpl: SHAPE_TEMPLATES.rect, ratio: 1 },
    triangle_eq: buildRegularTemplate(3, false),
    pentagon: buildRegularTemplate(5, false),
    hexagon: buildRegularTemplate(6, false),
    octagon: buildRegularTemplate(8, false),
    star: buildRegularTemplate(5, true)
};

function getShapeTemplate(type) {
    if (REGULAR_SHAPES[type]) return REGULAR_SHAPES[type].tpl;
    return SHAPE_TEMPLATES[type] || null;
}

function getShapeRatio(type) {
    if (REGULAR_SHAPES[type]) return REGULAR_SHAPES[type].ratio;
    return null;
}

// Sommets d'une forme polygonale (null pour ligne, flèche, cercle, ellipse)
function getShapeVertices(el) {
    if (el.shapeType === 'polygon') return el.points || [];
    const tpl = getShapeTemplate(el.shapeType);
    if (!tpl) return null;
    return tpl.map(([u, v]) => ({ x: el.x1 + u * (el.x2 - el.x1), y: el.y1 + v * (el.y2 - el.y1) }));
}

// Garde les proportions d'une forme régulière : (fx,fy) = coin fixe, (mx,my) = coin déplacé
function applyShapeRatio(type, fx, fy, mx, my) {
    const ratio = getShapeRatio(type);
    if (!ratio) return { x: mx, y: my };
    const dx = mx - fx, dy = my - fy;
    const size = Math.max(Math.abs(dx), Math.abs(dy) / ratio);
    return { x: fx + (dx < 0 ? -1 : 1) * size, y: fy + (dy < 0 ? -1 : 1) * size * ratio };
}

function getShapeFillStyle(el) {
    if (el.fillColor) return getRgbaColor(el.fillColor, el.fillOpacity != null ? el.fillOpacity : 1);
    if (el.fill) return getRgbaColor(el.color, 0.3); // anciennes formes
    return null;
}

function isPointInPolygon(x, y, pts) {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const xi = pts[i].x, yi = pts[i].y, xj = pts[j].x, yj = pts[j].y;
        if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / ((yj - yi) || 1e-9) + xi)) inside = !inside;
    }
    return inside;
}

function getPointsBoundingBox(pts) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    pts.forEach(p => {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
    });
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

// Redimensionne une liste de points proportionnellement à son cadre (poignées 0..3 = coins)
function scalePointsWithHandle(targetPts, origPts, origBox, handleIndex, dx, dy) {
    let newX1 = origBox.x, newY1 = origBox.y;
    let newX2 = origBox.x + origBox.w, newY2 = origBox.y + origBox.h;
    if (handleIndex === 0) { newX1 += dx; newY1 += dy; }
    else if (handleIndex === 1) { newX2 += dx; newY1 += dy; }
    else if (handleIndex === 2) { newX1 += dx; newY2 += dy; }
    else if (handleIndex === 3) { newX2 += dx; newY2 += dy; }
    const newW = newX2 - newX1, newH = newY2 - newY1;
    if (Math.abs(newW) <= 5 || Math.abs(newH) <= 5) return;
    for (let i = 0; i < targetPts.length; i++) {
        const pctX = origBox.w ? (origPts[i].x - origBox.x) / origBox.w : 0;
        const pctY = origBox.h ? (origPts[i].y - origBox.y) / origBox.h : 0;
        targetPts[i].x = newX1 + pctX * newW;
        targetPts[i].y = newY1 + pctY * newH;
    }
}

// Draw a single vector element on a canvas context
function drawVectorElement(ctx, el) {
    ctx.save();
    setupDrawingContext(ctx);
    
    if (el.type === 'stroke') {
        ctx.strokeStyle = el.color;
        ctx.lineWidth = el.width;
        if (el.tool === 'highlighter') {
            ctx.globalAlpha = 0.45;
            ctx.globalCompositeOperation = 'source-over';
        } else if (el.tool === 'eraser') {
            ctx.strokeStyle = 'rgba(0,0,0,1)';
            ctx.lineWidth = el.width || 45;
            ctx.globalAlpha = 1.0;
            ctx.globalCompositeOperation = 'destination-out';
        } else {
            ctx.globalAlpha = 1.0;
            ctx.globalCompositeOperation = 'source-over';
        }
        
        const pts = el.points;
        if (pts.length > 0) {
            if (pts.length === 1) {
                ctx.beginPath();
                ctx.moveTo(pts[0].x, pts[0].y);
                ctx.lineTo(pts[0].x + 0.1, pts[0].y);
                ctx.stroke();
            } else {
                ctx.beginPath();
                ctx.moveTo(pts[0].x, pts[0].y);
                for (let i = 1; i < pts.length - 1; i++) {
                    const xc = (pts[i].x + pts[i + 1].x) / 2;
                    const yc = (pts[i].y + pts[i + 1].y) / 2;
                    ctx.quadraticCurveTo(pts[i].x, pts[i].y, xc, yc);
                }
                ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
                ctx.stroke();
            }
        }
    } else if (el.type === 'shape') {
        ctx.strokeStyle = el.color;
        ctx.lineWidth = el.width;
        ctx.globalAlpha = 1.0;
        ctx.globalCompositeOperation = 'source-over';
        
        const x1 = el.x1, y1 = el.y1, x2 = el.x2, y2 = el.y2;
        
        ctx.beginPath();
        if (el.shapeType === 'line') {
            ctx.moveTo(x1, y1);
            ctx.lineTo(x2, y2);
            ctx.stroke();
        } else if (el.shapeType === 'arrow') {
            ctx.moveTo(x1, y1);
            ctx.lineTo(x2, y2);
            ctx.stroke();
            
            // Arrowhead calculations
            const angle = Math.atan2(y2 - y1, x2 - x1);
            const headLength = Math.max(12, el.width * 2.5);
            
            const h1x = x2 - headLength * Math.cos(angle - Math.PI / 6);
            const h1y = y2 - headLength * Math.sin(angle - Math.PI / 6);
            const h2x = x2 - headLength * Math.cos(angle + Math.PI / 6);
            const h2y = y2 - headLength * Math.sin(angle + Math.PI / 6);
            
            ctx.beginPath();
            ctx.moveTo(x2, y2);
            ctx.lineTo(h1x, h1y);
            ctx.lineTo(h2x, h2y);
            ctx.closePath();
            ctx.fillStyle = el.color;
            ctx.fill();
        } else {
            let hasPath = false;
            if (el.shapeType === 'circle') {
                const r = Math.sqrt((x2 - x1) * (x2 - x1) + (y2 - y1) * (y2 - y1));
                ctx.arc(x1, y1, r, 0, 2 * Math.PI);
                hasPath = true;
            } else if (el.shapeType === 'ellipse') {
                ctx.ellipse((x1 + x2) / 2, (y1 + y2) / 2, Math.abs(x2 - x1) / 2, Math.abs(y2 - y1) / 2, 0, 0, 2 * Math.PI);
                hasPath = true;
            } else {
                const verts = getShapeVertices(el);
                if (verts && verts.length >= 2) {
                    ctx.moveTo(verts[0].x, verts[0].y);
                    for (let i = 1; i < verts.length; i++) ctx.lineTo(verts[i].x, verts[i].y);
                    ctx.closePath();
                    hasPath = true;
                }
            }
            if (hasPath) {
                const fillStyle = getShapeFillStyle(el);
                if (fillStyle) {
                    ctx.fillStyle = fillStyle;
                    ctx.fill();
                }
                if (el.width > 0) ctx.stroke();
            }
        }
    }
    
    ctx.restore();
}

// --- MOVABLE IMAGES HELPERS ---
function deselectAllImages() {
    selectedImage = null;
    document.querySelectorAll('.movable-image-box').forEach(box => {
        box.classList.remove('selected');
    });
}

function selectImageElement(el) {
    deselectAllImages();
    selectedElement = null;
    selectedImage = el;
    if (el) {
        el.classList.add('selected');
    }
}

function deleteSelectedImage() {
    if (selectedImage) {
        selectedImage.remove();
        selectedImage = null;
        saveActiveTabTextboxes();
    }
}

function findImageAt(x, y) {
    const images = Array.from(document.querySelectorAll('.movable-image-box')).reverse();
    for (const img of images) {
        const ix = parseFloat(img.dataset.x) || 0;
        const iy = parseFloat(img.dataset.y) || 0;
        const iw = parseFloat(img.dataset.w) || 100;
        const ih = parseFloat(img.dataset.h) || 100;
        if (x >= ix && x <= ix + iw && y >= iy && y <= iy + ih) {
            return img;
        }
    }
    return null;
}

function findImageHandleAt(x, y) {
    if (!selectedImage) return null;
    const ix = parseFloat(selectedImage.dataset.x) || 0;
    const iy = parseFloat(selectedImage.dataset.y) || 0;
    const iw = parseFloat(selectedImage.dataset.w) || 100;
    const ih = parseFloat(selectedImage.dataset.h) || 100;
    const hitRadius = 24 / zoomScale;

    const handles = [
        { handle: 'nw', hx: ix, hy: iy },
        { handle: 'ne', hx: ix + iw, hy: iy },
        { handle: 'sw', hx: ix, hy: iy + ih },
        { handle: 'se', hx: ix + iw, hy: iy + ih }
    ];

    for (const h of handles) {
        const dist = Math.hypot(x - h.hx, y - h.hy);
        if (dist <= hitRadius) {
            return h.handle;
        }
    }
    return null;
}

function findImageDeleteBtnAt(x, y) {
    if (!selectedImage) return false;
    const ix = parseFloat(selectedImage.dataset.x) || 0;
    const iy = parseFloat(selectedImage.dataset.y) || 0;
    const iw = parseFloat(selectedImage.dataset.w) || 100;
    const btnX = ix + iw;
    const btnY = iy;
    const hitRadius = 24 / zoomScale;
    return Math.hypot(x - btnX, y - btnY) <= hitRadius;
}

// --- POINTER EVENT HANDLERS ---
function handlePointerDown(e) {
    if (e.button !== 0 && e.pointerType === 'mouse') return; // Left click only
    
    // Fermer le popover de réglage d'outils lors d'un clic sur la zone de dessin
    const popover = document.getElementById('tool-settings-popover');
    if (popover && !popover.classList.contains('hidden')) {
        popover.classList.add('hidden');
    }
    
    const canvas = document.getElementById('drawing-canvas');
    const rect = canvas.getBoundingClientRect();
    let rawX = e.clientX - rect.left;
    let rawY = e.clientY - rect.top;
    
    // Snap coordinates to Aristo square ruler if close by (in visual space coordinates)
    const snapped = (window.snapToAristo && activeTool !== 'eraser') ? window.snapToAristo(rawX, rawY) : null;
    if (snapped) {
        rawX = snapped.x;
        rawY = snapped.y;
    }
    
    // Convert visual/snapped coordinates to 1x space coordinates by dividing by zoomScale
    const x = rawX / zoomScale;
    const y = rawY / zoomScale;
    
    startX = x;
    startY = y;
    
    // 1. SELECT MODE
    if (activeTool === 'select') {
        // A. Clic sur le bouton supprimer ou poignée d'une image sélectionnée
        if (selectedImage) {
            if (findImageDeleteBtnAt(x, y)) {
                deleteSelectedImage();
                renderCurrentPage();
                return;
            }
            const imgHandle = findImageHandleAt(x, y);
            if (imgHandle) {
                isResizingImage = true;
                activeImageResizeHandle = imgHandle;
                imageDragStartX = x;
                imageDragStartY = y;
                startImageX = parseFloat(selectedImage.dataset.x) || 0;
                startImageY = parseFloat(selectedImage.dataset.y) || 0;
                startImageW = parseFloat(selectedImage.dataset.w) || 100;
                startImageH = parseFloat(selectedImage.dataset.h) || 100;
                startImageRatio = (startImageH > 0) ? (startImageW / startImageH) : 1;
                canvas.setPointerCapture(e.pointerId);
                return;
            }
        }
        
        // B. Clic sur le bouton supprimer ou poignée d'un tracé vectoriel sélectionné
        if (selectedElement) {
            const box = getElementBoundingBox(selectedElement);
            if (box) {
                const pad = 6 / zoomScale;
                const delX = box.x + box.w + pad + 14 / zoomScale;
                const delY = box.y - pad - 14 / zoomScale;
                const dist = Math.sqrt((x - delX) ** 2 + (y - delY) ** 2);
                if (dist <= 36 / zoomScale) {
                    deleteElement(selectedElement);
                    selectedElement = null;
                    renderCurrentPage();
                    return;
                }
            }
            
            const handles = getResizeHandles(selectedElement);
            for (let i = 0; i < handles.length; i++) {
                const h = handles[i];
                const dist = Math.sqrt((x - h.x) ** 2 + (y - h.y) ** 2);
                if (dist <= 24 / zoomScale) { // 15px hit-test radius
                    isResizing = true;
                    resizeHandleIndex = i;
                    dragStartX = x;
                    dragStartY = y;
                    dragStartElementCopy = JSON.parse(JSON.stringify(selectedElement));
                    if (selectedElement.type === 'stroke' || selectedElement.shapeType === 'polygon') {
                        dragStartStrokeBox = getElementBoundingBox(selectedElement);
                    }
                    canvas.setPointerCapture(e.pointerId);
                    return;
                }
            }
        }
        
        // C. Clic sur une image mobile pour la sélectionner et la déplacer
        const clickedImg = findImageAt(x, y);
        if (clickedImg) {
            selectImageElement(clickedImg);
            isDraggingImage = true;
            imageDragStartX = x;
            imageDragStartY = y;
            startImageX = parseFloat(clickedImg.dataset.x) || 0;
            startImageY = parseFloat(clickedImg.dataset.y) || 0;
            startImageW = parseFloat(clickedImg.dataset.w) || 100;
            startImageH = parseFloat(clickedImg.dataset.h) || 100;
            startImageRatio = (startImageH > 0) ? (startImageW / startImageH) : 1;
            canvas.setPointerCapture(e.pointerId);
            redrawDrawingCanvas();
            return;
        }
        
        // D. Clic sur un tracé/forme vectorielle
        const clickedEl = findElementAt(x, y);
        if (clickedEl) {
            deselectAllImages();
            selectedElement = clickedEl;
            isDraggingElement = true;
            dragStartX = x;
            dragStartY = y;
            dragStartElementCopy = JSON.parse(JSON.stringify(selectedElement));
            canvas.setPointerCapture(e.pointerId);
            redrawDrawingCanvas();
            return;
        }
        
        // E. Clic dans le vide -> désélection globale
        deselectAllImages();
        selectedElement = null;
        redrawDrawingCanvas();
        return;
    }
    
    // 2. TEXT MODE
    if (activeTool === 'text') {
        e.preventDefault();
        const defaultFontSize = 12;
        // Aligner précisément le curseur d'écriture avec le clic de l'utilisateur :
        // - Horizontalement : soustraire la bordure (1) et le padding-left (3) = 4 (en coordonnées 1x, ils suivent le zoom)
        // - Verticalement : soustraire la bordure + padding-top (2, en coordonnées 1x), et la hauteur de la ligne (environ 80% de la taille de police = 9.6px) pour que la ligne d'écriture soit sur le clic
        saveStateToUndo(true);
        createTextbox(x - 4, y - 2 - 0.65 * defaultFontSize, "", defaultFontSize, false, '#4f46e5');
        return;
    }
    
    // 2b. SCISSORS MODE
    if (activeTool === 'scissors') {
        e.preventDefault();
        if (scissorsMode === 'polygon') {
            handlePolyPointerDown('scissors', x, y, canvas, e);
            return;
        }
        isDrawing = true;
        canvas.setPointerCapture(e.pointerId);
        if (scissorsMode === 'lasso') {
            currentDrawingElement = { type: 'scissors', mode: 'lasso', points: [{ x, y }] };
        } else {
            currentDrawingElement = {
                type: 'scissors',
                mode: 'rect',
                x1: x, y1: y, x2: x, y2: y
            };
        }
        return;
    }
    
    // 2b'. POLYGONE LIBRE (sommets posés un par un)
    if (activeTool === 'shape' && shapeType === 'polygon') {
        e.preventDefault();
        handlePolyPointerDown('shape', x, y, canvas, e);
        return;
    }
    
    // 2c. LASER POINTER MODE
    if (activeTool === 'laser') {
        e.preventDefault();
        isDrawingLaser = true;
        activeLaserStroke = {
            id: Date.now(),
            points: [{ x, y, time: Date.now() }]
        };
        laserStrokes.push(activeLaserStroke);
        canvas.setPointerCapture(e.pointerId);
        startLaserAnimation();
        return;
    }
    
    // 3. DRAWING MODES (PEN, HIGHLIGHTER, ERASER, SHAPE)
    e.preventDefault();
    isDrawing = true;
    canvas.setPointerCapture(e.pointerId);
    
    saveStateToUndo();
    
    const tab = getActiveTab();
    if (tab) {
        const pageData = tab.pages[tab.currentPage];
        if (pageData) {
            if (activeTool === 'shape') {
                const useShapeConfig = (shapeToolSource === 'shape');
                currentDrawingElement = {
                    type: 'shape',
                    shapeType: shapeType,
                    color: useShapeConfig ? shapeConfig.color : strokeColor,
                    width: useShapeConfig ? shapeConfig.width : strokeWidth,
                    fill: false,
                    fillColor: useShapeConfig ? shapeConfig.fillColor : null,
                    fillOpacity: shapeConfig.fillOpacity,
                    x1: x, y1: y, x2: x, y2: y
                };
            } else {
                currentDrawingElement = {
                    type: 'stroke',
                    tool: activeTool,
                    color: strokeColor,
                    width: activeTool === 'eraser' ? eraserSize : strokeWidth,
                    points: [{ x, y }]
                };
            }
            pageData.elements.push(currentDrawingElement);
        }
    }
    
    redrawDrawingCanvas();
}

function handlePointerMove(e) {
    // Eraser cursor preview positioning
    const preview = document.getElementById('eraser-cursor-preview');
    if (preview) {
        if (activeTool === 'eraser') {
            preview.style.display = 'block';
            const size = eraserSize * zoomScale;
            preview.style.width = size + 'px';
            preview.style.height = size + 'px';
            preview.style.left = e.clientX + 'px';
            preview.style.top = e.clientY + 'px';
        } else {
            preview.style.display = 'none';
        }
    }

    const canvas = document.getElementById('drawing-canvas');
    const rect = canvas.getBoundingClientRect();
    let rawX = e.clientX - rect.left;
    let rawY = e.clientY - rect.top;
    
    const snapped = (window.snapToAristo && activeTool !== 'eraser') ? window.snapToAristo(rawX, rawY) : null;
    if (snapped) {
        rawX = snapped.x;
        rawY = snapped.y;
    }
    
    const x = rawX / zoomScale;
    const y = rawY / zoomScale;
    
    // 1. SELECT MODE
    if (activeTool === 'select') {
        if (isResizingImage && selectedImage) {
            e.preventDefault();
            const dx = x - imageDragStartX;
            const dy = y - imageDragStartY;
            
            let newW = startImageW;
            let newH = startImageH;
            let newX = startImageX;
            let newY = startImageY;
            
            if (activeImageResizeHandle === 'se') {
                newW = Math.max(30, startImageW + dx);
                newH = newW / startImageRatio;
            } else if (activeImageResizeHandle === 'sw') {
                newW = Math.max(30, startImageW - dx);
                newH = newW / startImageRatio;
                newX = startImageX + (startImageW - newW);
            } else if (activeImageResizeHandle === 'ne') {
                newW = Math.max(30, startImageW + dx);
                newH = newW / startImageRatio;
                newY = startImageY + (startImageH - newH);
            } else if (activeImageResizeHandle === 'nw') {
                newW = Math.max(30, startImageW - dx);
                newH = newW / startImageRatio;
                newX = startImageX + (startImageW - newW);
                newY = startImageY + (startImageH - newH);
            }
            
            selectedImage.dataset.x = newX;
            selectedImage.dataset.y = newY;
            selectedImage.dataset.w = newW;
            selectedImage.dataset.h = newH;
            selectedImage.style.left = `${newX * zoomScale}px`;
            selectedImage.style.top = `${newY * zoomScale}px`;
            selectedImage.style.width = `${newW * zoomScale}px`;
            selectedImage.style.height = `${newH * zoomScale}px`;
            return;
        }
        
        if (isDraggingImage && selectedImage) {
            e.preventDefault();
            const dx = x - imageDragStartX;
            const dy = y - imageDragStartY;
            const newX = startImageX + dx;
            const newY = startImageY + dy;
            selectedImage.dataset.x = newX;
            selectedImage.dataset.y = newY;
            selectedImage.style.left = `${newX * zoomScale}px`;
            selectedImage.style.top = `${newY * zoomScale}px`;
            return;
        }

        if (isResizing && selectedElement) {
            e.preventDefault();
            const dx = x - dragStartX;
            const dy = y - dragStartY;
            
            if (selectedElement.type === 'shape') {
                const shape = selectedElement;
                const orig = dragStartElementCopy;
                if (shape.shapeType === 'line' || shape.shapeType === 'arrow') {
                    if (resizeHandleIndex === 0) {
                        shape.x1 = orig.x1 + dx;
                        shape.y1 = orig.y1 + dy;
                    } else if (resizeHandleIndex === 1) {
                        shape.x2 = orig.x2 + dx;
                        shape.y2 = orig.y2 + dy;
                    }
                } else if (shape.shapeType === 'circle') {
                    if (resizeHandleIndex === 0) {
                        shape.x2 = orig.x2 + dx;
                        shape.y2 = orig.y2 + dy;
                    }
                } else if (shape.shapeType === 'polygon') {
                    if (dragStartStrokeBox) {
                        scalePointsWithHandle(shape.points, orig.points, dragStartStrokeBox, resizeHandleIndex, dx, dy);
                    }
                } else {
                    // Formes inscrites dans un cadre : poignées 0=(x1,y1) 1=(x2,y1) 2=(x1,y2) 3=(x2,y2)
                    const keys = [['x1', 'y1'], ['x2', 'y1'], ['x1', 'y2'], ['x2', 'y2']][resizeHandleIndex];
                    if (keys) {
                        const kx = keys[0], ky = keys[1];
                        const ox = (kx === 'x1') ? 'x2' : 'x1';
                        const oy = (ky === 'y1') ? 'y2' : 'y1';
                        const c = applyShapeRatio(shape.shapeType, orig[ox], orig[oy], orig[kx] + dx, orig[ky] + dy);
                        shape[kx] = c.x;
                        shape[ky] = c.y;
                    }
                }
            } else if (selectedElement.type === 'stroke') {
                const origBox = dragStartStrokeBox;
                if (origBox) {
                    let newX1 = origBox.x;
                    let newY1 = origBox.y;
                    let newX2 = origBox.x + origBox.w;
                    let newY2 = origBox.y + origBox.h;
                    
                    if (resizeHandleIndex === 0) { // TL
                        newX1 = origBox.x + dx;
                        newY1 = origBox.y + dy;
                    } else if (resizeHandleIndex === 1) { // TR
                        newX2 = origBox.x + origBox.w + dx;
                        newY1 = origBox.y + dy;
                    } else if (resizeHandleIndex === 2) { // BL
                        newX1 = origBox.x + dx;
                        newY2 = origBox.y + origBox.h + dy;
                    } else if (resizeHandleIndex === 3) { // BR
                        newX2 = origBox.x + origBox.w + dx;
                        newY2 = origBox.y + origBox.h + dy;
                    }
                    
                    const newW = newX2 - newX1;
                    const newH = newY2 - newY1;
                    
                    if (Math.abs(newW) > 5 && Math.abs(newH) > 5) {
                        const orig = dragStartElementCopy;
                        for (let i = 0; i < selectedElement.points.length; i++) {
                            const pctX = (orig.points[i].x - origBox.x) / origBox.w;
                            const pctY = (orig.points[i].y - origBox.y) / origBox.h;
                            selectedElement.points[i].x = newX1 + pctX * newW;
                            selectedElement.points[i].y = newY1 + pctY * newH;
                        }
                    }
                }
            }
            redrawDrawingCanvas();
        } else if (isDraggingElement && selectedElement) {
            e.preventDefault();
            const dx = x - dragStartX;
            const dy = y - dragStartY;
            
            if (selectedElement.type === 'stroke') {
                for (let i = 0; i < selectedElement.points.length; i++) {
                    selectedElement.points[i].x = dragStartElementCopy.points[i].x + dx;
                    selectedElement.points[i].y = dragStartElementCopy.points[i].y + dy;
                }
            } else if (selectedElement.type === 'shape' && selectedElement.shapeType === 'polygon') {
                for (let i = 0; i < selectedElement.points.length; i++) {
                    selectedElement.points[i].x = dragStartElementCopy.points[i].x + dx;
                    selectedElement.points[i].y = dragStartElementCopy.points[i].y + dy;
                }
            } else if (selectedElement.type === 'shape') {
                selectedElement.x1 = dragStartElementCopy.x1 + dx;
                selectedElement.y1 = dragStartElementCopy.y1 + dy;
                selectedElement.x2 = dragStartElementCopy.x2 + dx;
                selectedElement.y2 = dragStartElementCopy.y2 + dy;
            }
            redrawDrawingCanvas();
        }
        return;
    }
    
    // 2. LASER POINTER MODE
    if (activeTool === 'laser') {
        if (isDrawingLaser && activeLaserStroke) {
            e.preventDefault();
            activeLaserStroke.points.push({ x, y, time: Date.now() });
            startLaserAnimation();
        }
        return;
    }
    
    // Tracé point par point (polygone libre / découpe par segments)
    if (polyDraft && ((activeTool === 'scissors' && scissorsMode === 'polygon') || (activeTool === 'shape' && shapeType === 'polygon'))) {
        e.preventDefault();
        if (polyDraft.dragging && polyDraft.points.length > 0) {
            const last = polyDraft.points[polyDraft.points.length - 1];
            last.x = x;
            last.y = y;
        }
        polyDraft.hover = { x, y };
        renderPolyDraft();
        return;
    }
    
    if (activeTool === 'scissors') {
        if (isDrawing && currentDrawingElement && currentDrawingElement.mode === 'lasso') {
            e.preventDefault();
            const pts = currentDrawingElement.points;
            const last = pts[pts.length - 1];
            if (Math.hypot(x - last.x, y - last.y) >= 2 / zoomScale) pts.push({ x, y });
            redrawDrawingCanvas();
            const lctx = document.getElementById('drawing-canvas').getContext('2d');
            drawCutPreview(lctx, pts, null, true);
            return;
        }
        if (isDrawing && currentDrawingElement) {
            e.preventDefault();
            currentDrawingElement.x2 = x;
            currentDrawingElement.y2 = y;
            
            redrawDrawingCanvas();
            
            const drawingCanvas = document.getElementById('drawing-canvas');
            const ctx = drawingCanvas.getContext('2d');
            const dpr = window.devicePixelRatio || 1;
            
            ctx.save();
            ctx.strokeStyle = '#4f46e5';
            ctx.lineWidth = 2 / zoomScale;
            ctx.setLineDash([6 / zoomScale, 6 / zoomScale]);
            
            const rx = Math.min(currentDrawingElement.x1, currentDrawingElement.x2);
            const ry = Math.min(currentDrawingElement.y1, currentDrawingElement.y2);
            const rw = Math.abs(currentDrawingElement.x2 - currentDrawingElement.x1);
            const rh = Math.abs(currentDrawingElement.y2 - currentDrawingElement.y1);
            
            ctx.strokeRect(rx, ry, rw, rh);
            ctx.fillStyle = 'rgba(79, 70, 229, 0.15)';
            ctx.fillRect(rx, ry, rw, rh);
            ctx.restore();
        }
        return;
    }
    
    if (!isDrawing || !currentDrawingElement) return;
    e.preventDefault();
    
    if (currentDrawingElement.type === 'shape') {
        const c = applyShapeRatio(currentDrawingElement.shapeType, currentDrawingElement.x1, currentDrawingElement.y1, x, y);
        currentDrawingElement.x2 = c.x;
        currentDrawingElement.y2 = c.y;
    } else {
        currentDrawingElement.points.push({ x, y });
    }
    
    redrawDrawingCanvas();
}

function handlePointerUp(e) {
    const canvas = document.getElementById('drawing-canvas');
    
    if (activeTool === 'laser') {
        isDrawingLaser = false;
        activeLaserStroke = null;
        if (canvas) canvas.releasePointerCapture(e.pointerId);
        return;
    }
    
    // Fin d'un appui pendant un tracé point par point : le sommet est posé
    if (polyDraft && ((activeTool === 'scissors' && scissorsMode === 'polygon') || (activeTool === 'shape' && shapeType === 'polygon'))) {
        polyDraft.dragging = false;
        try { canvas.releasePointerCapture(e.pointerId); } catch (err) {}
        renderPolyDraft();
        return;
    }
    
    if (activeTool === 'scissors') {
        if (isDrawing && currentDrawingElement && currentDrawingElement.mode === 'lasso') {
            isDrawing = false;
            try { canvas.releasePointerCapture(e.pointerId); } catch (err) {}
            const pts = currentDrawingElement.points;
            currentDrawingElement = null;
            redrawDrawingCanvas();
            if (pts.length >= 3) cropWhiteboardPolygon(pts);
            return;
        }
        if (isDrawing && currentDrawingElement) {
            isDrawing = false;
            canvas.releasePointerCapture(e.pointerId);
            
            const x1 = currentDrawingElement.x1;
            const y1 = currentDrawingElement.y1;
            const x2 = currentDrawingElement.x2;
            const y2 = currentDrawingElement.y2;
            currentDrawingElement = null;
            
            // Clean the drawing canvas first (removes the dashed selection box) without re-rendering background
            const drawingCanvas = document.getElementById('drawing-canvas');
            if (drawingCanvas) {
                const ctx = drawingCanvas.getContext('2d');
                const dpr = window.devicePixelRatio || 1;
                ctx.clearRect(0, 0, drawingCanvas.width / dpr, drawingCanvas.height / dpr);
                const tab = getActiveTab();
                if (tab) {
                    const pageData = tab.pages[tab.currentPage];
                    if (pageData && pageData.elements) {
                        pageData.elements.forEach(el => {
                            drawVectorElement(ctx, el);
                        });
                    }
                }
            }
            
            cropWhiteboardArea(x1, y1, x2, y2);
        }
        return;
    }
    
    if (activeTool === 'select') {
        if (isResizingImage) {
            isResizingImage = false;
            activeImageResizeHandle = null;
            if (canvas) canvas.releasePointerCapture(e.pointerId);
            saveActiveTabTextboxes();
            if (isThumbnailsPanelOpen) {
                renderThumbnails();
            }
            return;
        }
        if (isDraggingImage) {
            isDraggingImage = false;
            if (canvas) canvas.releasePointerCapture(e.pointerId);
            saveActiveTabTextboxes();
            if (isThumbnailsPanelOpen) {
                renderThumbnails();
            }
            return;
        }
        if (isResizing) {
            isResizing = false;
            resizeHandleIndex = -1;
            dragStartElementCopy = null;
            dragStartStrokeBox = null;
            if (canvas) canvas.releasePointerCapture(e.pointerId);
            redrawDrawingCanvas();
            if (isThumbnailsPanelOpen) {
                renderThumbnails();
            }
        } else if (isDraggingElement) {
            isDraggingElement = false;
            dragStartElementCopy = null;
            if (canvas) canvas.releasePointerCapture(e.pointerId);
            
            if (isThumbnailsPanelOpen) {
                renderThumbnails();
            }
        }
        return;
    }
    
    if (!isDrawing) return;
    
    isDrawing = false;
    canvas.releasePointerCapture(e.pointerId);
    
    // Une forme créée par un simple tapotement (sans glisser) est retirée
    if (currentDrawingElement && currentDrawingElement.type === 'shape' && currentDrawingElement.shapeType !== 'polygon') {
        const ce = currentDrawingElement;
        if (Math.hypot(ce.x2 - ce.x1, ce.y2 - ce.y1) < 3) {
            const tabU = getActiveTab();
            const pageU = tabU ? tabU.pages[tabU.currentPage] : null;
            if (pageU && pageU.elements) {
                const idx = pageU.elements.indexOf(ce);
                if (idx > -1) pageU.elements.splice(idx, 1);
            }
        }
    }
    currentDrawingElement = null;
    
    redrawDrawingCanvas();
    debouncedSaveWhiteboard();
    
    if (isThumbnailsPanelOpen) {
        renderThumbnails();
    }
}

// --- VECTOR MATH FUNCTIONS (SELECTION & BOUNDS) ---

// Distance from point (x,y) to segment (x1,y1)-(x2,y2)
function getDistanceToSegment(x, y, x1, y1, x2, y2) {
    const A = x - x1;
    const B = y - y1;
    const C = x2 - x1;
    const D = y2 - y1;
    
    const dot = A * C + B * D;
    const lenSq = C * C + D * D;
    let param = -1;
    if (lenSq !== 0) param = dot / lenSq;
    
    let xx, yy;
    if (param < 0) {
        xx = x1;
        yy = y1;
    } else if (param > 1) {
        xx = x2;
        yy = y2;
    } else {
        xx = x1 + param * C;
        yy = y1 + param * D;
    }
    
    const dx = x - xx;
    const dy = y - yy;
    return Math.sqrt(dx * dx + dy * dy);
}

// Distance from point (x,y) to a multi-point stroke
function getDistanceToStroke(x, y, stroke) {
    const pts = stroke.points;
    if (pts.length === 0) return Infinity;
    if (pts.length === 1) {
        const dx = x - pts[0].x;
        const dy = y - pts[0].y;
        return Math.sqrt(dx * dx + dy * dy);
    }
    let minD = Infinity;
    for (let i = 0; i < pts.length - 1; i++) {
        const d = getDistanceToSegment(x, y, pts[i].x, pts[i].y, pts[i+1].x, pts[i+1].y);
        if (d < minD) minD = d;
    }
    return minD;
}

// Calculate the visual bounding box of a vector element
function getElementBoundingBox(el) {
    if (el.type === 'stroke') {
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        el.points.forEach(p => {
            if (p.x < minX) minX = p.x;
            if (p.x > maxX) maxX = p.x;
            if (p.y < minY) minY = p.y;
            if (p.y > maxY) maxY = p.y;
        });
        
        let w = maxX - minX;
        let h = maxY - minY;
        
        // Enforce a minimum size of 8 units (coordinates space) so that single-point dots are selectable and delete handle is visible
        if (w < 8) {
            const cx = minX + w / 2;
            minX = cx - 4;
            w = 8;
        }
        if (h < 8) {
            const cy = minY + h / 2;
            minY = cy - 4;
            h = 8;
        }
        
        return { x: minX, y: minY, w, h };
    } else if (el.type === 'shape') {
        if (el.shapeType === 'polygon') {
            return getPointsBoundingBox(el.points || []);
        } else if (el.shapeType === 'circle') {
            const r = Math.sqrt((el.x2 - el.x1) ** 2 + (el.y2 - el.y1) ** 2);
            return { x: el.x1 - r, y: el.y1 - r, w: 2 * r, h: 2 * r };
        } else {
            const minX = Math.min(el.x1, el.x2);
            const maxX = Math.max(el.x1, el.x2);
            const minY = Math.min(el.y1, el.y2);
            const maxY = Math.max(el.y1, el.y2);
            return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
        }
    }
    return null;
}

// Find topmost element under coordinates (x,y)
function findElementAt(x, y) {
    const tab = getActiveTab();
    if (!tab) return null;
    const pageData = tab.pages[tab.currentPage];
    if (!pageData || !pageData.elements) return null;
    
    const elements = pageData.elements;
    for (let i = elements.length - 1; i >= 0; i--) {
        const el = elements[i];
        if (el.type === 'stroke') {
            if (el.tool === 'eraser') continue;
            
            const dist = getDistanceToStroke(x, y, el);
            const tolerance = Math.max(10, el.width / 2 + 8);
            if (dist <= tolerance) return el;
        } else if (el.type === 'shape') {
            if (el.shapeType === 'line' || el.shapeType === 'arrow') {
                const dist = getDistanceToSegment(x, y, el.x1, el.y1, el.x2, el.y2);
                const tolerance = Math.max(10, el.width / 2 + 8);
                if (dist <= tolerance) return el;
            } else if (el.shapeType === 'circle') {
                const r = Math.sqrt((el.x2 - el.x1) ** 2 + (el.y2 - el.y1) ** 2);
                const distToCenter = Math.sqrt((x - el.x1) ** 2 + (y - el.y1) ** 2);
                const distToBorder = Math.abs(distToCenter - r);
                const tolerance = Math.max(10, el.width / 2 + 8);
                if (distToBorder <= tolerance || distToCenter <= r) return el;
            } else if (el.shapeType === 'ellipse') {
                const tolerance = Math.max(10, el.width / 2 + 8);
                const cx = (el.x1 + el.x2) / 2, cy = (el.y1 + el.y2) / 2;
                const rx = Math.abs(el.x2 - el.x1) / 2 + tolerance, ry = Math.abs(el.y2 - el.y1) / 2 + tolerance;
                if (rx > 0 && ry > 0 && ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1) return el;
            } else {
                const verts = getShapeVertices(el);
                if (verts && verts.length >= 2) {
                    const tolerance = Math.max(10, el.width / 2 + 8);
                    for (let k = 0; k < verts.length; k++) {
                        const a = verts[k], b = verts[(k + 1) % verts.length];
                        if (getDistanceToSegment(x, y, a.x, a.y, b.x, b.y) <= tolerance) return el;
                    }
                    if (verts.length >= 3 && isPointInPolygon(x, y, verts)) return el;
                }
            }
        }
    }
    return null;
}

function deleteElement(el) {
    const tab = getActiveTab();
    if (!tab) return;
    const pageData = tab.pages[tab.currentPage];
    if (!pageData) return;
    
    saveStateToUndo();
    
    const index = pageData.elements.indexOf(el);
    if (index > -1) {
        pageData.elements.splice(index, 1);
    }
}

function getResizeHandles(el) {
    if (el.type === 'shape') {
        if (el.shapeType === 'line' || el.shapeType === 'arrow') {
            return [
                { x: el.x1, y: el.y1 },
                { x: el.x2, y: el.y2 }
            ];
        } else if (el.shapeType === 'circle') {
            // Circumference handle
            return [
                { x: el.x2, y: el.y2 }
            ];
        } else if (el.shapeType === 'polygon') {
            const box = getElementBoundingBox(el);
            return [
                { x: box.x, y: box.y },
                { x: box.x + box.w, y: box.y },
                { x: box.x, y: box.y + box.h },
                { x: box.x + box.w, y: box.y + box.h }
            ];
        } else {
            return [
                { x: el.x1, y: el.y1 },
                { x: el.x2, y: el.y1 },
                { x: el.x1, y: el.y2 },
                { x: el.x2, y: el.y2 }
            ];
        }
    } else if (el.type === 'stroke') {
        const box = getElementBoundingBox(el);
        if (box) {
            return [
                { x: box.x, y: box.y },
                { x: box.x + box.w, y: box.y },
                { x: box.x, y: box.y + box.h },
                { x: box.x + box.w, y: box.y + box.h }
            ];
        }
    }
    return [];
}

// Draw bounding box dashed border with delete badge (scales with zoom)
function drawSelectionHighlight(ctx, el) {
    const box = getElementBoundingBox(el);
    if (!box) return;
    
    ctx.save();
    
    // We are inside scaled context, so scale down styling widths so they remain constant visually
    ctx.strokeStyle = '#4f46e5';
    ctx.lineWidth = 1.5 / zoomScale;
    ctx.setLineDash([4 / zoomScale, 4 / zoomScale]);
    const pad = 6 / zoomScale;
    ctx.strokeRect(box.x - pad, box.y - pad, box.w + 2 * pad, box.h + 2 * pad);
    
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#4f46e5';
    ctx.lineWidth = 2 / zoomScale;
    ctx.setLineDash([]);
    const hs = 8 / zoomScale; // Slightly larger for TBI touch targets
    
    const handles = getResizeHandles(el);
    handles.forEach(h => {
        ctx.beginPath();
        ctx.arc(h.x, h.y, hs / 2, 0, 2 * Math.PI);
        ctx.fill();
        ctx.stroke();
    });
    
    const delX = box.x + box.w + pad + 14 / zoomScale;
    const delY = box.y - pad - 14 / zoomScale;
    const delR = 14 / zoomScale;
    
    ctx.beginPath();
    ctx.arc(delX, delY, delR, 0, 2 * Math.PI);
    ctx.fillStyle = '#ef4444';
    ctx.fill();
    
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2 / zoomScale;
    ctx.beginPath();
    ctx.moveTo(delX - 5 / zoomScale, delY - 5 / zoomScale);
    ctx.lineTo(delX + 5 / zoomScale, delY + 5 / zoomScale);
    ctx.moveTo(delX + 5 / zoomScale, delY - 5 / zoomScale);
    ctx.lineTo(delX - 5 / zoomScale, delY + 5 / zoomScale);
    ctx.stroke();
    
    ctx.restore();
}

// --- TOOL & COLOR SWITCHERS ---
function setWhiteboardTool(toolName) {
    // Abandonner un tracé point par point non terminé
    if (polyDraft) {
        polyDraft = null;
        redrawDrawingCanvas();
    }
    
    // Fermer le popover de réglage d'outils lors du changement d'outil
    const popover = document.getElementById('tool-settings-popover');
    
    let isClickingActive = false;
    if (toolName === 'pen1' || toolName === 'pen2' || toolName === 'pen3') {
        isClickingActive = (activeTool === 'pen' && activePen === toolName);
    } else if (toolName === 'highlighter') {
        isClickingActive = (activeTool === 'highlighter');
    } else if (toolName === 'line' || toolName === 'line2') {
        isClickingActive = (activeTool === 'shape' && shapeType === 'line' && shapeToolSource === toolName);
    } else {
        isClickingActive = (activeTool === toolName);
    }
    
    if (isClickingActive) {
        // Si on clique sur l'outil déjà actif, on affiche/masque ses réglages instantanément
        if (toolName === 'pen1' || toolName === 'pen2' || toolName === 'pen3' || toolName === 'highlighter' || toolName === 'line' || toolName === 'line2' || toolName === 'eraser') {
            toggleToolSettingsPopover(toolName, `tool-btn-${toolName}`);
            return;
        }
    } else {
        if (popover) popover.classList.add('hidden');
    }
    
    // Sauvegarder les textboxes uniquement si on quitte le mode texte ou sélection
    if (activeTool === 'text' || activeTool === 'select') {
        saveActiveTabTextboxes();
    }
    
    let targetTool = toolName;
    if (toolName === 'pen1' || toolName === 'pen2' || toolName === 'pen3') {
        targetTool = 'pen';
        activePen = toolName;
        strokeColor = toolConfigs[toolName].color;
        strokeWidth = toolConfigs[toolName].width;
    } else if (toolName === 'shape') {
        shapeToolSource = 'shape';
        setShapeType(lastShapeType);
    } else if (toolName === 'line' || toolName === 'line2') {
        targetTool = 'shape';
        shapeToolSource = toolName;
        shapeType = 'line';
        strokeColor = toolConfigs[toolName].color;
        strokeWidth = toolConfigs[toolName].width;
    } else if (toolName === 'highlighter') {
        targetTool = 'highlighter';
        strokeColor = toolConfigs.highlighter.color;
        strokeWidth = toolConfigs.highlighter.width;
    } else if (toolName === 'laser') {
        targetTool = 'laser';
    }
    
    activeTool = targetTool;
    
    // Notify widgets that the active tool has changed
    if (typeof window.updateAbaqueDrawingCanvasState === 'function') {
        window.updateAbaqueDrawingCanvasState();
    }
    
    document.querySelectorAll('.tool-btn').forEach(btn => {
        if (btn.id === `tool-btn-${toolName}`) {
            btn.classList.add('active');
        } else {
            btn.classList.remove('active');
        }
    });
    
    updateToolButtonStyles();
    
    const eraserSizeSelect = document.getElementById('eraser-size-select');
    if (eraserSizeSelect) {
        if (toolName === 'eraser') {
            eraserSizeSelect.classList.remove('hidden');
        } else {
            eraserSizeSelect.classList.add('hidden');
        }
    }
    
    const shapeContainer = document.getElementById('shape-select-container');
    if (shapeContainer) {
        if (toolName === 'shape') {
            shapeContainer.classList.remove('hidden');
        } else {
            shapeContainer.classList.add('hidden');
        }
    }
    
    const scissorsContainer = document.getElementById('scissors-mode-container');
    if (scissorsContainer) {
        if (toolName === 'scissors') {
            scissorsContainer.classList.remove('hidden');
            setScissorsMode(scissorsMode);
        } else {
            scissorsContainer.classList.add('hidden');
        }
    }
    
    const preview = document.getElementById('eraser-cursor-preview');
    if (preview) {
        preview.style.display = 'none';
    }
    
    // Manage textbox dragging and styling modes
    const layer = document.getElementById('annotations-layer');
    if (layer) {
        layer.classList.remove('select-mode-active', 'text-mode-active');
        layer.style.pointerEvents = 'none'; // Set to none so clicks pass through to select drawings
        if (toolName === 'select') {
            layer.classList.add('select-mode-active');
        } else if (toolName === 'text') {
            layer.classList.add('text-mode-active');
        }
    }
    const imgLayer = document.getElementById('images-layer');
    if (imgLayer) {
        imgLayer.classList.remove('select-mode-active');
        if (toolName === 'select') {
            imgLayer.classList.add('select-mode-active');
        }
    }
    
    // Update cursor style on drawing canvas
    const canvas = document.getElementById('drawing-canvas');
    if (canvas) {
        canvas.className = 'absolute inset-0 z-20 touch-none';
        if (targetTool === 'pen') canvas.classList.add('canvas-cursor-pen');
        if (targetTool === 'highlighter') canvas.classList.add('canvas-cursor-highlighter');
        if (targetTool === 'eraser') canvas.classList.add('canvas-cursor-eraser');
        if (targetTool === 'laser') canvas.classList.add('canvas-cursor-laser');
        if (targetTool === 'text') canvas.style.cursor = 'text';
        if (targetTool === 'shape' || targetTool === 'scissors') canvas.style.cursor = 'crosshair';
        if (targetTool === 'select') canvas.style.cursor = 'default';
    }
    
    if (toolName !== 'select') {
        if (selectedElement || selectedImage) {
            selectedElement = null;
            deselectAllImages();
            redrawDrawingCanvas();
        }
    }
}

// Logique pour le popover de réglage d'outil (couleurs & épaisseurs)
function toggleToolSettingsPopover(toolName, btnId) {
    const popover = document.getElementById('tool-settings-popover');
    if (!popover) return;
    
    const btn = document.getElementById(btnId);
    if (!btn) return;
    
    // Si le popover est déjà affiché pour cet outil, on le cache
    if (!popover.classList.contains('hidden') && popover.dataset.tool === toolName) {
        popover.classList.add('hidden');
        return;
    }
    
    popover.dataset.tool = toolName;
    popover.classList.remove('hidden');
    
    // Positionner le popover de manière centrée au-dessus du bouton
    const btnRect = btn.getBoundingClientRect();
    const bottomBarRect = document.getElementById('whiteboard-bottom-bar').getBoundingClientRect();
    
    const relativeLeft = btnRect.left - bottomBarRect.left + (btnRect.width / 2) - 144; // 144 est la moitié de la largeur w-72 (288px)
    popover.style.left = `${Math.max(10, Math.min(bottomBarRect.width - 298, relativeLeft))}px`;
    
    // Rendu dynamique de la grille de couleurs (12 options)
    const colorGrid = document.getElementById('popover-color-grid');
    if (colorGrid) {
        if (toolName === 'eraser') {
            colorGrid.parentElement.style.display = 'none';
        } else {
            colorGrid.parentElement.style.display = 'block';
        }
        
        colorGrid.innerHTML = '';
        const colors = [
            '#1e293b', // Ardoise / Noir
            '#3b82f6', // Bleu
            '#06b6d4', // Turquoise
            '#10b981', // Vert
            '#84cc16', // Vert clair
            '#eab308', // Jaune
            '#f97316', // Orange
            '#ef4444', // Rouge
            '#ec4899', // Rose
            '#8b5cf6', // Violet
            '#78350f', // Brun
            '#ffffff'  // Blanc
        ];
        
        const activeColor = toolConfigs[toolName] ? toolConfigs[toolName].color : '#1e293b';
        
        colors.forEach(c => {
            const dot = document.createElement('button');
            dot.className = `w-7 h-7 rounded-full border-2 transition active:scale-90 cursor-pointer flex items-center justify-center ${c === '#ffffff' ? 'border-neutral-300' : 'border-transparent'}`;
            dot.style.backgroundColor = c;
            if (c === activeColor) {
                dot.classList.add('border-indigo-600', 'ring-2', 'ring-indigo-300');
            }
            dot.addEventListener('click', () => {
                if (toolConfigs[toolName]) {
                    toolConfigs[toolName].color = c;
                }
                setStrokeColor(c);
                popover.classList.add('hidden'); // Ferme le popover
                updateToolButtonStyles();
            });
            colorGrid.appendChild(dot);
        });
    }
    
    // Rendu dynamique des épaisseurs de trait (5 niveaux)
    const widthRow = document.getElementById('popover-width-row');
    if (widthRow) {
        // Mettre à jour le titre de la section d'épaisseur
        const widthSection = widthRow.parentElement;
        const widthTitle = widthSection.querySelector('span');
        if (widthTitle) {
            widthTitle.textContent = toolName === 'eraser' ? 'Taille de la gomme' : 'Épaisseur du trait';
        }

        widthRow.innerHTML = '';
        const thicknesses = toolName === 'highlighter' ? [
            { value: 3, label: 'Très fin' },
            { value: 4.5, label: 'Fin' },
            { value: 8, label: 'Moyen' },
            { value: 12, label: 'Large' },
            { value: 20, label: 'Géant' }
        ] : toolName === 'eraser' ? [
            { value: 8, label: 'Très fin' },
            { value: 15, label: 'Fin' },
            { value: 35, label: 'Moyen' },
            { value: 60, label: 'Large' },
            { value: 1000, label: 'Géant' }
        ] : [
            { value: 1, label: 'Très fin' },
            { value: 2, label: 'Fin' },
            { value: 3, label: 'Moyen' },
            { value: 5, label: 'Large' },
            { value: 7, label: 'Géant' }
        ];
        
        const activeWidth = toolName === 'eraser' ? eraserSize : (toolConfigs[toolName] ? toolConfigs[toolName].width : 3);
        
        thicknesses.forEach(t => {
            const btnT = document.createElement('button');
            btnT.className = `px-2.5 py-1 text-[10px] font-bold border-2 rounded-lg transition active:scale-95 cursor-pointer ${t.value === activeWidth ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-neutral-100 text-neutral-600 border-neutral-300 hover:bg-neutral-200'}`;
            btnT.textContent = t.label;
            btnT.addEventListener('click', () => {
                if (toolName === 'eraser') {
                    eraserSize = t.value;
                    localStorage.setItem('tbi_eraser_size', eraserSize);
                } else if (toolConfigs[toolName]) {
                    toolConfigs[toolName].width = t.value;
                    setStrokeWidth(t.value);
                }
                popover.classList.add('hidden'); // Ferme le popover
            });
            widthRow.appendChild(btnT);
        });
    }
}

// Met à jour la couleur des icônes SVG des outils en fonction de leur configuration
function updateToolButtonStyles() {
    const pen1Btn = document.getElementById('tool-btn-pen1');
    const pen2Btn = document.getElementById('tool-btn-pen2');
    const pen3Btn = document.getElementById('tool-btn-pen3');
    const highlighterBtn = document.getElementById('tool-btn-highlighter');
    const lineBtn = document.getElementById('tool-btn-line');
    
    if (pen1Btn) {
        pen1Btn.style.color = toolConfigs.pen1.color;
        const svg = pen1Btn.querySelector('svg');
        if (svg) svg.style.color = toolConfigs.pen1.color;
    }
    if (pen2Btn) {
        pen2Btn.style.color = toolConfigs.pen2.color;
        const svg = pen2Btn.querySelector('svg');
        if (svg) svg.style.color = toolConfigs.pen2.color;
    }
    if (pen3Btn) {
        pen3Btn.style.color = toolConfigs.pen3.color;
        const svg = pen3Btn.querySelector('svg');
        if (svg) svg.style.color = toolConfigs.pen3.color;
    }
    if (highlighterBtn) {
        highlighterBtn.style.color = toolConfigs.highlighter.color;
        const svg = highlighterBtn.querySelector('svg');
        if (svg) svg.style.color = toolConfigs.highlighter.color;
    }
    if (lineBtn) {
        lineBtn.style.color = toolConfigs.line.color;
        const svg = lineBtn.querySelector('svg');
        if (svg) svg.style.color = toolConfigs.line.color;
    }
    const line2Btn = document.getElementById('tool-btn-line2');
    if (line2Btn) {
        line2Btn.style.color = toolConfigs.line2.color;
        const svg = line2Btn.querySelector('svg');
        if (svg) svg.style.color = toolConfigs.line2.color;
    }
}

// Logique d'animation pour le pointeur laser
function startLaserAnimation() {
    if (!laserAnimFrame) {
        laserAnimFrame = requestAnimationFrame(animateLaser);
    }
}

function animateLaser() {
    const now = Date.now();
    let hasPoints = false;
    
    laserStrokes.forEach(stroke => {
        stroke.points = stroke.points.filter(p => now - p.time < 1000); // Durée de 1 seconde
        if (stroke.points.length > 0) hasPoints = true;
    });
    
    laserStrokes = laserStrokes.filter(stroke => stroke.points.length > 0);
    
    redrawDrawingCanvas();
    
    if (hasPoints) {
        laserAnimFrame = requestAnimationFrame(animateLaser);
    } else {
        laserAnimFrame = null;
    }
}

function drawLaserStroke(ctx, stroke) {
    if (!stroke || stroke.points.length < 2) return;
    
    const now = Date.now();
    
    // Draw outer glow (thick red/rose trail)
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    
    for (let i = 1; i < stroke.points.length; i++) {
        const p1 = stroke.points[i - 1];
        const p2 = stroke.points[i];
        const age = now - p2.time;
        const opacity = Math.max(0, 1 - age / 1000);
        if (opacity <= 0) continue;
        
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.strokeStyle = `rgba(255, 34, 85, ${opacity * 0.6})`;
        ctx.lineWidth = 14;
        ctx.stroke();
    }
    
    // Draw inner core (thin white line)
    for (let i = 1; i < stroke.points.length; i++) {
        const p1 = stroke.points[i - 1];
        const p2 = stroke.points[i];
        const age = now - p2.time;
        const opacity = Math.max(0, 1 - age / 1000);
        if (opacity <= 0) continue;
        
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.strokeStyle = `rgba(255, 255, 255, ${opacity})`;
        ctx.lineWidth = 4;
        ctx.stroke();
    }
    
    // Leading glowing dot
    const lastPt = stroke.points[stroke.points.length - 1];
    const ageLast = now - lastPt.time;
    const opacityLast = Math.max(0, 1 - ageLast / 1000);
    if (opacityLast > 0) {
        ctx.beginPath();
        ctx.arc(lastPt.x, lastPt.y, 8, 0, 2 * Math.PI);
        ctx.fillStyle = `rgba(255, 255, 255, ${opacityLast})`;
        ctx.shadowColor = '#ff2255';
        ctx.shadowBlur = 10;
        ctx.fill();
    }
    
    ctx.restore();
}

function setStrokeColor(color) {
    strokeColor = color;
    updatePaletteSelection();
    
    if (activeTool === 'select' && selectedElement) {
        saveStateToUndo();
        selectedElement.color = color;
        redrawDrawingCanvas();
        debouncedSaveWhiteboard();
    }
}

function updatePaletteSelection() {
    document.querySelectorAll('.color-dot').forEach(dot => {
        if (dot.getAttribute('data-color') === strokeColor) {
            dot.classList.add('active');
        } else {
            dot.classList.remove('active');
        }
    });
}

function setStrokeWidth(widthValue) {
    strokeWidth = parseFloat(widthValue);
    
    if (activeTool === 'select' && selectedElement) {
        saveStateToUndo();
        selectedElement.width = strokeWidth;
        redrawDrawingCanvas();
        debouncedSaveWhiteboard();
    }
}

// --- SHAPE MANAGEMENT ---
function setShapeType(type) {
    if (polyDraft && polyDraft.kind === 'shape') {
        polyDraft = null;
        redrawDrawingCanvas();
    }
    shapeType = type;
    lastShapeType = type;
    try { localStorage.setItem('tbi_last_shape', type); } catch (err) {}
    if (typeof updateShapeNameLabel === 'function') updateShapeNameLabel(type);
    
    document.querySelectorAll('.shape-btn').forEach(btn => {
        if (btn.id === `shape-btn-${type}`) {
            btn.classList.add('active');
        } else {
            btn.classList.remove('active');
        }
    });
}

// --- BACKGROUND STYLING ---
function setBoardBackground(styleName) {
    const tab = getActiveTab();
    if (!tab) return;
    const pageNum = tab.currentPage;
    let pageData = tab.pages[pageNum];
    if (!pageData) {
        pageData = { 
            elements: [], 
            textboxes: [], 
            backgroundType: styleName,
            undoStack: [],
            redoStack: []
        };
        tab.pages[pageNum] = pageData;
    }
    
    saveStateToUndo();
    pageData.backgroundType = styleName;
    
    // Adapt drawing color for high contrast automatically
    if (styleName === 'blackboard') {
        if (strokeColor === '#1e293b') {
            setStrokeColor('#ffffff');
        }
    } else {
        if (strokeColor === '#ffffff') {
            setStrokeColor('#1e293b');
        }
    }
    
    renderCurrentPage();
}

// --- EDITABLE ARIAL TEXT ANNOTATIONS ---
function createTextbox(x, y, initialText = "", fontSize = 12, underline = false, color = '#4f46e5', isPostIt = false, rotation = 0) {
    const layer = document.getElementById('annotations-layer');
    if (!layer) return;
    
    const textBox = document.createElement('div');
    textBox.className = 'text-box';
    if (isPostIt) {
        textBox.classList.add('post-it-box');
        textBox.dataset.isPostIt = 'true';
        if (!initialText && (fontSize === 8 || fontSize === 10 || fontSize === 12 || fontSize === 20)) {
            fontSize = 10;
        }
    }
    textBox.style.left = `${x * zoomScale}px`;
    textBox.style.top = `${y * zoomScale}px`;
    textBox.style.fontSize = `${fontSize * zoomScale}px`;
    // Les marges intérieures/bordures suivent le zoom (voir styles.css) pour que le texte reste à sa place
    textBox.style.setProperty('--zs', zoomScale);
    applyTextboxRotation(textBox, rotation);
    textBox.style.color = color;
    textBox.style.textDecoration = underline ? 'underline' : 'none';
    
    // Save 1x attributes
    textBox.dataset.x = x;
    textBox.dataset.y = y;
    textBox.dataset.fontSize = fontSize;
    textBox.dataset.underline = underline;
    textBox.dataset.color = color;
    
    // Delete handle
    const deleteBtn = document.createElement('span');
    deleteBtn.className = 'text-box-delete';
    deleteBtn.innerHTML = '✕';
    deleteBtn.contentEditable = false;
    deleteBtn.title = 'Supprimer cette zone de texte';
    deleteBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        clearTimeout(textboxBlurTimeout);
        saveStateToUndo(true); // permet de récupérer la zone avec la flèche « Annuler »
        textBox.remove();
        hideTextboxToolbar();
        saveActiveTabTextboxes();
    });
    textBox.appendChild(deleteBtn);
    
    // Poignée de rotation (« roulette ») : glisser pour faire pivoter le cadre
    const rotateHandle = document.createElement('span');
    rotateHandle.className = 'text-box-rotate';
    rotateHandle.innerHTML = '⟳';
    rotateHandle.contentEditable = false;
    rotateHandle.title = 'Glisser pour faire pivoter (double-clic : remettre droit)';
    setupTextboxRotateHandle(textBox, rotateHandle);
    textBox.appendChild(rotateHandle);
    
    // Content editable text node
    const textSpan = document.createElement('div');
    textSpan.className = 'text-content-node outline-none';
    textSpan.contentEditable = 'true';
    textSpan.spellcheck = false;
    textSpan.setAttribute('autocomplete', 'off');
    textSpan.setAttribute('autocorrect', 'off');
    textSpan.setAttribute('autocapitalize', 'off');
    textSpan.textContent = initialText || "Écrivez ici...";
    textBox.appendChild(textSpan);
    
    // Gérer la composition des touches mortes (^, ¨, ~, `) sur Mac et claviers AZERTY
    let isComposing = false;
    textSpan.addEventListener('compositionstart', () => {
        isComposing = true;
    });
    textSpan.addEventListener('compositionend', () => {
        isComposing = false;
        saveActiveTabTextboxes();
    });
    
    let textBeforeEdit = null;
    let textboxesBeforeEdit = null;
    textSpan.addEventListener('focus', () => {
        clearTimeout(textboxBlurTimeout);
        if (textBeforeEdit === null) {
            textBeforeEdit = textSpan.textContent;
            const t = getActiveTab();
            textboxesBeforeEdit = t ? collectTextboxItems(t, t.currentPage) : null;
        }
        if (textSpan.textContent === "Écrivez ici...") {
            textSpan.textContent = "";
        }
        showTextboxToolbar(textBox);
    });
    
    textSpan.addEventListener('blur', () => {
        textboxBlurTimeout = setTimeout(() => {
            if (textSpan.textContent.trim() === "") {
                textSpan.textContent = "Écrivez ici...";
            }
            hideTextboxToolbar();
            // Mémoriser l'ancien texte dans l'historique (sauf pour une zone qui vient d'être créée)
            if (textBeforeEdit !== null && textboxesBeforeEdit && textBox.isConnected &&
                textSpan.textContent !== textBeforeEdit &&
                textBeforeEdit.trim() !== '' && textBeforeEdit !== "Écrivez ici...") {
                saveStateToUndo(true, textboxesBeforeEdit);
            }
            textBeforeEdit = null;
            textboxesBeforeEdit = null;
            saveActiveTabTextboxes();
        }, 250);
    });
    
    textSpan.addEventListener('input', (e) => {
        if (isComposing || (e && e.isComposing)) return;
        saveActiveTabTextboxes();
    });
    
    textBox.addEventListener('pointerdown', (e) => {
        if (e.target === deleteBtn || e.target === rotateHandle) return;
        if (activeTool === 'text' && e.target !== textSpan) {
            e.preventDefault();
            textSpan.focus();
        }
    });
    
    textBox.addEventListener('click', (e) => {
        if (e.target !== deleteBtn && e.target !== rotateHandle) {
            textSpan.focus();
        }
    });
    
    layer.appendChild(textBox);
    makeTextBoxDraggable(textBox);
    
    if (!initialText) {
        textSpan.focus();
        const range = document.createRange();
        range.selectNodeContents(textSpan);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
    }
}

function handleGlobalPaste(e) {
    // Ne gérer le coller que si le tableau blanc est actif
    if (typeof activeTab !== 'undefined' && activeTab !== 'whiteboard') return;
    
    const clipboardData = e.clipboardData || window.clipboardData;
    if (!clipboardData) return;
    
    const items = clipboardData.items;
    let imageFound = false;
    
    for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item.type.indexOf('image') !== -1) {
            const file = item.getAsFile();
            const reader = new FileReader();
            reader.onload = function(event) {
                const src = event.target.result;
                
                const img = new Image();
                img.onload = function() {
                    const originalW = img.width;
                    const originalH = img.height;
                    
                    // Centrer l'image collée dans le viewport
                    const viewport = document.getElementById('whiteboard-viewport');
                    const scrollLeft = viewport ? viewport.scrollLeft : 0;
                    const scrollTop = viewport ? viewport.scrollTop : 0;
                    const clientWidth = viewport ? viewport.clientWidth : 800;
                    const clientHeight = viewport ? viewport.clientHeight : 600;
                    
                    let displayW = originalW;
                    let displayH = originalH;
                    
                    // Ajuster pour qu'elle tienne dans 80% du viewport au maximum au départ
                    const maxW = clientWidth * 0.8;
                    const maxH = clientHeight * 0.8;
                    if (displayW > maxW || displayH > maxH) {
                        const ratio = Math.min(maxW / displayW, maxH / displayH);
                        displayW = Math.round(displayW * ratio);
                        displayH = Math.round(displayH * ratio);
                    }
                    
                    const x = (scrollLeft + clientWidth / 2 - displayW / 2) / zoomScale;
                    const y = (scrollTop + clientHeight / 2 - displayH / 2) / zoomScale;
                    
                    createMovableImage(x, y, displayW, displayH, src);
                    saveActiveTabTextboxes();
                    setWhiteboardTool('select');
                    const allImgs = document.querySelectorAll('.movable-image-box');
                    if (allImgs.length > 0) {
                        selectImageElement(allImgs[allImgs.length - 1]);
                    }
                };
                img.src = src;
            };
            reader.readAsDataURL(file);
            imageFound = true;
            e.preventDefault();
            break;
        }
    }
    
    if (!imageFound) {
        const text = clipboardData.getData('text');
        if (text && text.trim() !== "") {
            // Si l'utilisateur est déjà en train de taper dans un champ, laisser faire le comportement par défaut
            if (document.activeElement && (
                document.activeElement.contentEditable === 'true' || 
                document.activeElement.tagName === 'INPUT' || 
                document.activeElement.tagName === 'TEXTAREA' ||
                document.activeElement.classList.contains('text-content-node')
            )) {
                return;
            }
            
            // Sinon, créer une nouvelle boîte de texte au centre de l'écran
            const viewport = document.getElementById('whiteboard-viewport');
            const scrollLeft = viewport ? viewport.scrollLeft : 0;
            const scrollTop = viewport ? viewport.scrollTop : 0;
            const clientWidth = viewport ? viewport.clientWidth : 800;
            const clientHeight = viewport ? viewport.clientHeight : 600;
            
            const x = (scrollLeft + clientWidth / 2 - 60) / zoomScale;
            const y = (scrollTop + clientHeight / 2 - 20) / zoomScale;
            
            createTextbox(x, y, text, 12, false, '#4f46e5');
            saveActiveTabTextboxes();
            e.preventDefault();
        }
    }
}

function makeTextBoxDraggable(el) {
    let pos1 = 0, pos2 = 0, pos3 = 0, pos4 = 0;
    
    el.addEventListener('mousedown', dragMouseDown);
    el.addEventListener('touchstart', dragMouseDown, { passive: false });
    
    function dragMouseDown(e) {
        if (activeTool !== 'select') return;
        if (document.activeElement === el.querySelector('.text-content-node') || e.target.classList.contains('text-box-delete') || e.target.classList.contains('text-box-rotate')) return;
        
        if (e.touches && e.touches.length > 0) {
            pos3 = e.touches[0].clientX;
            pos4 = e.touches[0].clientY;
        } else {
            pos3 = e.clientX;
            pos4 = e.clientY;
        }
        
        document.addEventListener('mouseup', closeDragElement);
        document.addEventListener('mousemove', elementDrag);
        document.addEventListener('touchend', closeDragElement);
        document.addEventListener('touchmove', elementDrag, { passive: false });
    }
    
    function elementDrag(e) {
        e.preventDefault();
        
        let clientX, clientY;
        if (e.touches && e.touches.length > 0) {
            clientX = e.touches[0].clientX;
            clientY = e.touches[0].clientY;
        } else {
            clientX = e.clientX;
            clientY = e.clientY;
        }
        
        pos1 = pos3 - clientX;
        pos2 = pos4 - clientY;
        pos3 = clientX;
        pos4 = clientY;
        
        el.style.top = (el.offsetTop - pos2) + "px";
        el.style.left = (el.offsetLeft - pos1) + "px";
    }
    
    function closeDragElement() {
        document.removeEventListener('mouseup', closeDragElement);
        document.removeEventListener('mousemove', elementDrag);
        document.removeEventListener('touchend', closeDragElement);
        document.removeEventListener('touchmove', elementDrag);
        
        // Convert dragged position back to 1x coordinates space
        el.dataset.x = el.offsetLeft / zoomScale;
        el.dataset.y = el.offsetTop / zoomScale;
        
        if (el.classList.contains('movable-image-box')) {
            el.dataset.w = el.offsetWidth / zoomScale;
            el.dataset.h = el.offsetHeight / zoomScale;
        }
        
        saveActiveTabTextboxes();
    }
}

// --- ROTATION DES ZONES DE TEXTE ---
function normalizeAngle(deg) {
    let a = Math.round(deg) % 360;
    if (a > 180) a -= 360;
    if (a <= -180) a += 360;
    return a;
}

function applyTextboxRotation(el, deg) {
    const a = normalizeAngle(deg || 0);
    el.dataset.rotation = a;
    el.style.transform = a ? `rotate(${a}deg)` : '';
}

function updateRotationDisplay(el) {
    const disp = document.getElementById('textbox-rotation-display');
    if (disp && el) disp.textContent = `${parseFloat(el.dataset.rotation) || 0}°`;
}

function rotateActiveTextbox(delta) {
    if (!activeEditingTextbox) return;
    const current = parseFloat(activeEditingTextbox.dataset.rotation) || 0;
    applyTextboxRotation(activeEditingTextbox, delta === 0 ? 0 : current + delta);
    updateRotationDisplay(activeEditingTextbox);
    saveActiveTabTextboxes();
}
window.rotateActiveTextbox = rotateActiveTextbox;

function setupTextboxRotateHandle(textBox, handle) {
    let startPointerAngle = 0, startRotation = 0, cx = 0, cy = 0, dragging = false;
    
    const pivotScreenPoint = () => {
        // Point de pivot = bord gauche, au milieu de la 1re ligne (voir transform-origin dans styles.css)
        const layer = textBox.offsetParent || textBox.parentElement;
        const r = layer.getBoundingClientRect();
        const fs = parseFloat(getComputedStyle(textBox).fontSize) || 12;
        return {
            x: r.left + textBox.offsetLeft,
            y: r.top + textBox.offsetTop + (textBox.dataset.isPostIt === 'true' ? 12.5 * zoomScale + 0.75 * fs : 2 * zoomScale + 0.6 * fs)
        };
    };
    
    const stop = (e) => { e.stopPropagation(); };
    handle.addEventListener('mousedown', stop);
    handle.addEventListener('touchstart', stop, { passive: true });
    handle.addEventListener('click', stop);
    
    handle.addEventListener('pointerdown', (e) => {
        e.preventDefault(); // garde le focus dans la zone de texte
        e.stopPropagation();
        const p = pivotScreenPoint();
        cx = p.x; cy = p.y;
        startPointerAngle = Math.atan2(e.clientY - cy, e.clientX - cx) * 180 / Math.PI;
        startRotation = parseFloat(textBox.dataset.rotation) || 0;
        dragging = true;
        clearTimeout(textboxBlurTimeout);
        try { handle.setPointerCapture(e.pointerId); } catch (err) {}
    });
    handle.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        e.preventDefault();
        const ang = Math.atan2(e.clientY - cy, e.clientX - cx) * 180 / Math.PI;
        let rot = startRotation + (ang - startPointerAngle);
        rot = normalizeAngle(rot);
        if (Math.abs(rot) <= 3) rot = 0; // aimant : revient à l'horizontale
        applyTextboxRotation(textBox, rot);
        if (activeEditingTextbox === textBox) updateRotationDisplay(textBox);
    });
    const end = (e) => {
        if (!dragging) return;
        dragging = false;
        try { handle.releasePointerCapture(e.pointerId); } catch (err) {}
        saveActiveTabTextboxes();
        const span = textBox.querySelector('.text-content-node');
        if (span && document.activeElement !== span) span.focus();
    };
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
    handle.addEventListener('dblclick', (e) => {
        e.preventDefault();
        e.stopPropagation();
        applyTextboxRotation(textBox, 0);
        if (activeEditingTextbox === textBox) updateRotationDisplay(textBox);
        saveActiveTabTextboxes();
    });
}

// Formatting active textbox toolbar actions
function showTextboxToolbar(el) {
    activeEditingTextbox = el;
    const toolbar = document.getElementById('textbox-toolbar');
    if (!toolbar) return;
    
    toolbar.classList.remove('hidden');
    
    // Position toolbar above the focused text-box
    const top = el.offsetTop - 50;
    const left = el.offsetLeft + (el.offsetWidth - toolbar.offsetWidth) / 2;
    
    toolbar.style.top = `${Math.max(10, top)}px`;
    toolbar.style.left = `${Math.max(10, left)}px`;
    
    // Update toolbar indicator states
    const size = parseInt(el.dataset.fontSize) || 10;
    document.getElementById('textbox-size-display').textContent = `${size}px`;
    updateRotationDisplay(el);
    
    const underline = el.dataset.underline === 'true';
    const btnU = document.getElementById('btn-textbox-underline');
    if (btnU) {
        if (underline) {
            btnU.classList.add('bg-indigo-600', 'text-white');
        } else {
            btnU.classList.remove('bg-indigo-600', 'text-white');
        }
    }
}

function hideTextboxToolbar() {
    const toolbar = document.getElementById('textbox-toolbar');
    if (toolbar) {
        toolbar.classList.add('hidden');
    }
    activeEditingTextbox = null;
}

function changeActiveTextboxSize(delta) {
    if (!activeEditingTextbox) return;
    const currentSize = parseInt(activeEditingTextbox.dataset.fontSize) || 10;
    const newSize = Math.max(6, Math.min(72, currentSize + delta));
    
    activeEditingTextbox.dataset.fontSize = newSize;
    activeEditingTextbox.style.fontSize = `${newSize * zoomScale}px`;
    
    document.getElementById('textbox-size-display').textContent = `${newSize}px`;
    saveActiveTabTextboxes();
    
    showTextboxToolbar(activeEditingTextbox);
}

function toggleActiveTextboxUnderline() {
    if (!activeEditingTextbox) return;
    const isUnderline = activeEditingTextbox.dataset.underline === 'true';
    const newUnderline = !isUnderline;
    
    activeEditingTextbox.dataset.underline = newUnderline;
    activeEditingTextbox.style.textDecoration = newUnderline ? 'underline' : 'none';
    
    const btnU = document.getElementById('btn-textbox-underline');
    if (btnU) {
        if (newUnderline) {
            btnU.classList.add('bg-indigo-600', 'text-white');
        } else {
            btnU.classList.remove('bg-indigo-600', 'text-white');
        }
    }
    saveActiveTabTextboxes();
}

function changeActiveTextboxColor(color) {
    if (!activeEditingTextbox) return;
    activeEditingTextbox.dataset.color = color;
    activeEditingTextbox.style.color = color;
    saveActiveTabTextboxes();
}

// Hook called by Curriculum panel to insert items onto the whiteboard
window.addTextToWhiteboard = function(text) {
    const container = document.getElementById('whiteboard-viewport');
    const x = container ? container.clientWidth / 2 - 150 : 150;
    const y = container ? container.clientHeight / 2 - 30 : 150;
    
    const existing = document.querySelectorAll('.text-box').length;
    const offset = existing * 25;
    
    // Always insert text box at center mapped back to 1x coordinate space (fontsize 12 and color blue for curriculum items)
    createTextbox(x / zoomScale + offset, y / zoomScale + offset, text, 12, false, '#4f46e5');
    saveActiveTabTextboxes();
};

// --- PDF IMPORT AND RENDERING ---
function importPdfFile(file) {
    if (!isPdfFile(file)) return;
    showImportToast('Ouverture de « ' + file.name + ' »…');
    try { saveActiveTabTextboxes(); } catch (e) { console.warn('[Import] saveActiveTabTextboxes :', e); }
    
    if (typeof pdfjsLib === 'undefined') {
        showImportToast('Le lecteur PDF (pdf.min.js) n\'est pas chargé.\nRechargez la page (Cmd+Maj+R).', true);
        return;
    }
    
    const fileReader = new FileReader();
    fileReader.onerror = function() {
        console.error('[Import] FileReader :', fileReader.error);
        showImportToast('Le fichier n\'a pas pu être lu sur le disque.\n' + (fileReader.error ? fileReader.error.message : ''), true);
    };
    fileReader.onload = function() {
        const arrayBuffer = this.result;
        // Copie intacte pour la sauvegarde : pdf.js "transfère" (vide) le buffer qu'on lui donne
        const bufferForStorage = arrayBuffer.slice(0);
        const typedarray = new Uint8Array(arrayBuffer);
        
        pdfjsLib.GlobalWorkerOptions.workerSrc = 'pdf.worker.min.js';
        
        let pdfSettled = false;
        const pdfTimeout = setTimeout(() => {
            if (!pdfSettled) showImportToast('Le PDF met anormalement longtemps à s\'ouvrir (plus de 20 s).', true);
        }, 20000);
        
        pdfjsLib.getDocument(typedarray).promise.then(pdf => {
            pdfSettled = true;
            clearTimeout(pdfTimeout);
            try { saveActiveTabTextboxes(); } catch (e) { console.warn('[Import] saveActiveTabTextboxes :', e); }
            
            // Save widget states of current tab
            const currentTab = getActiveTab();
            if (currentTab && typeof window.saveWidgetStatesForTab === 'function') {
                window.saveWidgetStatesForTab(currentTab);
            }
            
            const tabId = 'tab-' + Date.now() + '-' + Math.floor(Math.random() * 1000);
            const tabName = file.name.replace(/\.[^/.]+$/, "");
            
            // Save PDF binary to IndexedDB persistently
            TbiFileStore.setFile(tabId, {
                type: 'pdf',
                name: file.name,
                buffer: bufferForStorage
            });
            
            const newTab = {
                id: tabId,
                name: tabName,
                type: 'pdf',
                pdfDoc: pdf,
                currentPage: 1,
                totalPages: pdf.numPages,
                pages: {}
            };
            
            boardTabs.push(newTab);
            activeTabId = tabId;
            selectedElement = null;
            zoomScale = 1.0;
            updateZoomUI();
            
            // Restore widget states for the new tab (initially empty)
            if (typeof window.syncWidgetStatesForTab === 'function') {
                window.syncWidgetStatesForTab(newTab);
            }
            
            renderTabsUI();
            renderCurrentPage();
            
            // Open thumbnails panel automatically since a PDF was loaded
            const sidebar = document.getElementById('pdf-thumbnails-sidebar');
            if (sidebar) {
                isThumbnailsPanelOpen = true;
                sidebar.style.width = '240px';
                renderThumbnails();
            }
            debouncedSaveWhiteboard();
            showImportToast('« ' + file.name + ' » ouvert (' + pdf.numPages + ' page' + (pdf.numPages > 1 ? 's' : '') + ').');
        }).catch(err => {
            pdfSettled = true;
            clearTimeout(pdfTimeout);
            console.error("PDF Loading Error:", err);
            showImportToast("Erreur lors de l'ouverture du PDF :\n" + (err && err.message ? err.message : err), true);
        });
    };
    fileReader.readAsArrayBuffer(file);
}

window.relinkPdfToActiveTab = function(file) {
    const tab = getActiveTab();
    if (!tab || tab.type !== 'pdf' || !isPdfFile(file)) return;
    
    const fileReader = new FileReader();
    fileReader.onload = function() {
        const arrayBuffer = this.result;
        const bufferForStorage = arrayBuffer.slice(0);
        const typedarray = new Uint8Array(arrayBuffer);
        
        pdfjsLib.GlobalWorkerOptions.workerSrc = 'pdf.worker.min.js';
        pdfjsLib.getDocument(typedarray).promise.then(pdf => {
            tab.pdfDoc = pdf;
            tab.totalPages = pdf.numPages;
            
            TbiFileStore.setFile(tab.id, {
                type: 'pdf',
                name: file.name,
                buffer: bufferForStorage
            });
            
            renderTabsUI();
            renderCurrentPage();
            if (isThumbnailsPanelOpen) {
                renderThumbnails();
            }
            debouncedSaveWhiteboard();
        }).catch(err => {
            console.error("PDF Relink Error:", err);
            alert("Erreur lors de la lecture du fichier PDF :\n" + (err && err.message ? err.message : err));
        });
    };
    fileReader.readAsArrayBuffer(file);
};

function loadPdfFile(event) {
    const file = event.target.files[0];
    if (!file || file.type !== 'application/pdf') {
        alert("Veuillez charger un fichier PDF valide.");
        return;
    }
    importPdfFile(file);
    event.target.value = '';
}

function loadImportedFile(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    console.log('[Import] Fichier choisi :', file.name, '| type :', JSON.stringify(file.type), '|', file.size, 'octets');
    
    if (isPdfFile(file)) {
        try {
            importPdfFile(file);
        } catch (err) {
            console.error('[Import] Erreur :', err);
            showImportToast('Impossible d\'ouvrir le PDF :\n' + (err && err.message ? err.message : err), true);
        }
    } else if (file.type.startsWith('image/')) {
        loadImageAsNewTab(file);
    } else {
        alert("Format de fichier non supporté. Veuillez choisir un PDF ou une image.");
    }
    event.target.value = '';
}

function loadImageAsNewTab(file) {
    saveActiveTabTextboxes();
    
    // Save widget states of current tab
    const currentTab = getActiveTab();
    if (currentTab && typeof window.saveWidgetStatesForTab === 'function') {
        window.saveWidgetStatesForTab(currentTab);
    }
    
    const reader = new FileReader();
    reader.onload = function(e) {
        const dataUrl = e.target.result;
        const img = new Image();
        img.onload = function() {
            const tabId = 'tab-' + Date.now() + '-' + Math.floor(Math.random() * 1000);
            const tabName = file.name.replace(/\.[^/.]+$/, "");
            
            TbiFileStore.setFile(tabId, {
                type: 'image',
                name: file.name,
                dataUrl: dataUrl
            });
            
            const newTab = {
                id: tabId,
                name: tabName,
                type: 'whiteboard',
                currentPage: 1,
                totalPages: 1,
                pages: {
                    1: {
                        elements: [],
                        textboxes: [],
                        backgroundType: 'blank',
                        bgImage: img,
                        imgScale: null,
                        imgXOffset: null,
                        imgYOffset: null,
                        undoStack: [],
                        redoStack: []
                    }
                }
            };
            
            boardTabs.push(newTab);
            activeTabId = tabId;
            selectedElement = null;
            zoomScale = 1.0;
            updateZoomUI();
            
            if (typeof window.syncWidgetStatesForTab === 'function') {
                window.syncWidgetStatesForTab(newTab);
            }
            
            renderTabsUI();
            renderCurrentPage();
            debouncedSaveWhiteboard();
        };
        img.src = dataUrl;
    };
    reader.readAsDataURL(file);
}

// État temporaire du fichier image pour le modal d'importation
let pendingImageFile = null;

function showImageImportModal(file) {
    pendingImageFile = file;
    const modal = document.getElementById('image-import-modal');
    if (!modal) return;
    
    const tab = getActiveTab();
    
    // Configurer le bouton Arrière-plan
    const bgBtn = document.getElementById('img-modal-bg-btn');
    if (bgBtn) {
        if (!tab || tab.type === 'pdf') {
            bgBtn.disabled = true;
            bgBtn.classList.add('opacity-50', 'cursor-not-allowed');
            bgBtn.title = "Impossible sur un onglet PDF";
        } else {
            bgBtn.disabled = false;
            bgBtn.classList.remove('opacity-50', 'cursor-not-allowed');
            bgBtn.title = "";
        }
    }
    
    // Configurer le bouton Objet déplaçable
    const moveBtn = document.getElementById('img-modal-move-btn');
    if (moveBtn) {
        if (!tab) {
            moveBtn.disabled = true;
            moveBtn.classList.add('opacity-50', 'cursor-not-allowed');
        } else {
            moveBtn.disabled = false;
            moveBtn.classList.remove('opacity-50', 'cursor-not-allowed');
        }
    }
    
    modal.classList.remove('hidden');
}

function closeImageImportModal() {
    const modal = document.getElementById('image-import-modal');
    if (modal) {
        modal.classList.add('hidden');
    }
    pendingImageFile = null;
}

function loadImageAsBackground(file) {
    if (!file) return;
    const tab = getActiveTab();
    if (!tab || tab.type === 'pdf') return;
    
    const reader = new FileReader();
    reader.onload = function(e) {
        const dataUrl = e.target.result;
        const img = new Image();
        img.onload = function() {
            const pageNum = tab.currentPage;
            let pageData = tab.pages[pageNum];
            if (!pageData) {
                pageData = { 
                    elements: [], 
                    textboxes: [], 
                    backgroundType: 'blank',
                    rotation: 0,
                    undoStack: [],
                    redoStack: []
                };
                tab.pages[pageNum] = pageData;
            }
            pageData.bgImage = img;
            pageData.imgScale = null;
            pageData.imgXOffset = null;
            pageData.imgYOffset = null;
            
            TbiFileStore.setFile(`${tab.id}_page_${pageNum}_bg`, {
                type: 'image_bg',
                name: file.name,
                dataUrl: dataUrl
            });
            
            renderCurrentPage();
            if (isThumbnailsPanelOpen) {
                renderThumbnails();
            }
            debouncedSaveWhiteboard();
        };
        img.src = dataUrl;
    };
    reader.readAsDataURL(file);
}

function loadImageAsMovable(file) {
    if (!file) return;
    const tab = getActiveTab();
    if (!tab) return;
    
    const reader = new FileReader();
    reader.onload = function(event) {
        const src = event.target.result;
        const img = new Image();
        img.onload = function() {
            const originalW = img.width;
            const originalH = img.height;
            
            // Centrer l'image dans le viewport
            const viewport = document.getElementById('whiteboard-viewport');
            const scrollLeft = viewport ? viewport.scrollLeft : 0;
            const scrollTop = viewport ? viewport.scrollTop : 0;
            const clientWidth = viewport ? viewport.clientWidth : 800;
            const clientHeight = viewport ? viewport.clientHeight : 600;
            
            let displayW = originalW;
            let displayH = originalH;
            
            // Ajuster pour qu'elle tienne dans 80% du viewport au maximum au départ
            const maxW = clientWidth * 0.8;
            const maxH = clientHeight * 0.8;
            if (displayW > maxW || displayH > maxH) {
                const ratio = Math.min(maxW / displayW, maxH / displayH);
                displayW = Math.round(displayW * ratio);
                displayH = Math.round(displayH * ratio);
            }
            
            const x = (scrollLeft + clientWidth / 2 - displayW / 2) / zoomScale;
            const y = (scrollTop + clientHeight / 2 - displayH / 2) / zoomScale;
            
            createMovableImage(x, y, displayW, displayH, src);
            saveActiveTabTextboxes();
            setWhiteboardTool('select');
            const allImgs = document.querySelectorAll('.movable-image-box');
            if (allImgs.length > 0) {
                selectImageElement(allImgs[allImgs.length - 1]);
            }
        };
        img.src = src;
    };
    reader.readAsDataURL(file);
}

function loadImageFile(event) {
    const file = event.target.files[0];
    if (!file || !file.type.startsWith('image/')) {
        alert("Veuillez insérer un fichier image valide.");
        return;
    }
    
    showImageImportModal(file);
    event.target.value = '';
}

function renderPdfPage() {
    const tab = getActiveTab();
    if (!tab || !tab.pdfDoc) return;
    
    const pageNum = tab.currentPage;
    
    // Un seul rendu à la fois sur le canvas de fond : on annule le précédent,
    // on attend qu'il soit réellement arrêté, et seul le rendu le plus récent dessine.
    const myGeneration = ++pdfRenderGeneration;
    const previousTask = activeRenderTask;
    if (previousTask) {
        previousTask.cancel();
        activeRenderTask = null;
    }
    
    tab.pdfDoc.getPage(pageNum).then(async page => {
        if (previousTask) {
            try { await previousTask.promise; } catch (e) { /* annulé */ }
        }
        if (myGeneration !== pdfRenderGeneration) return;
        const bgCanvas = document.getElementById('bg-canvas');
        if (!bgCanvas) return;
        const bgCtx = bgCanvas.getContext('2d');
        const container = document.getElementById('whiteboard-viewport');
        if (!container) return;
        
        let pageData = tab.pages[pageNum];
        if (!pageData) {
            pageData = {
                elements: [],
                textboxes: [],
                backgroundType: 'blank',
                rotation: 0,
                undoStack: [],
                redoStack: []
            };
            tab.pages[pageNum] = pageData;
        }
        
        const totalRotation = ((page.rotate || 0) + (pageData.rotation || 0)) % 360;
        const dpr = window.devicePixelRatio || 1;
        const tempViewport = page.getViewport({ scale: 1.0, rotation: totalRotation });
        
        // Lock scale and offsets based on first render to prevent misalignment on window resize (like HDMI plug/unplug)
        if (pageData.pdfScale === undefined || pageData.pdfScale === null) {
            const scaleX = container.clientWidth / tempViewport.width;
            const scaleY = container.clientHeight / tempViewport.height;
            pageData.pdfScale = Math.min(scaleX, scaleY) * 0.96;
            pageData.pdfXOffset = (container.clientWidth - tempViewport.width * pageData.pdfScale) / 2;
            pageData.pdfYOffset = (container.clientHeight - tempViewport.height * pageData.pdfScale) / 2;
        }
        
        const scale = pageData.pdfScale;
        
        // Render at Retina scale adjusted by zoomScale with rotation
        const viewport = page.getViewport({ scale: scale * zoomScale * dpr, rotation: totalRotation });
        
        bgCanvas.width = container.clientWidth * zoomScale * dpr;
        bgCanvas.height = container.clientHeight * zoomScale * dpr;
        bgCanvas.style.width = container.clientWidth * zoomScale + 'px';
        bgCanvas.style.height = container.clientHeight * zoomScale + 'px';
        
        const xOffset = pageData.pdfXOffset * zoomScale * dpr;
        const yOffset = pageData.pdfYOffset * zoomScale * dpr;
        
        bgCtx.clearRect(0, 0, bgCanvas.width, bgCanvas.height);
        
        const renderCtx = {
            canvasContext: bgCtx,
            viewport: viewport,
            transform: [1, 0, 0, 1, xOffset, yOffset]
        };
        
        const renderTask = page.render(renderCtx);
        activeRenderTask = renderTask;
        
        renderTask.promise.then(() => {
            if (activeRenderTask === renderTask) {
                activeRenderTask = null;
            }
            // Update bottom navigation page numbers
            const pageIndicator = document.getElementById('pdf-page-num-bottom');
            if (pageIndicator) {
                pageIndicator.textContent = `${pageNum} / ${tab.totalPages}`;
            }
        }).catch(err => {
            if (err.name === 'RenderingCancelledException') {
                // Do nothing
            } else {
                console.error("PDF render error:", err);
            }
        });
    });
}

function renderImageToBg(img) {
    const bgCanvas = document.getElementById('bg-canvas');
    if (!bgCanvas) return;
    const bgCtx = bgCanvas.getContext('2d');
    const container = document.getElementById('whiteboard-viewport');
    if (!container) return;
    
    const tab = getActiveTab();
    if (!tab) return;
    const pageNum = tab.currentPage;
    let pageData = tab.pages[pageNum];
    if (!pageData) {
        pageData = {
            elements: [],
            textboxes: [],
            backgroundType: 'blank',
            rotation: 0,
            undoStack: [],
            redoStack: []
        };
        tab.pages[pageNum] = pageData;
    }
    
    const rotation = (pageData.rotation || 0) % 360;
    const w = container.clientWidth;
    const h = container.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    
    bgCanvas.width = w * zoomScale * dpr;
    bgCanvas.height = h * zoomScale * dpr;
    bgCanvas.style.width = w * zoomScale + 'px';
    bgCanvas.style.height = h * zoomScale + 'px';
    
    bgCtx.clearRect(0, 0, bgCanvas.width, bgCanvas.height);
    
    const isRotated90or270 = (rotation === 90 || rotation === 270);
    const effWidth = isRotated90or270 ? img.height : img.width;
    const effHeight = isRotated90or270 ? img.width : img.height;
    
    // Lock scale and offsets based on first render to prevent misalignment on window resize
    if (pageData.imgScale === undefined || pageData.imgScale === null) {
        const scaleX = w / effWidth;
        const scaleY = h / effHeight;
        pageData.imgScale = Math.min(scaleX, scaleY) * 0.96;
        pageData.imgXOffset = (w - effWidth * pageData.imgScale) / 2;
        pageData.imgYOffset = (h - effHeight * pageData.imgScale) / 2;
    }
    
    const scale = pageData.imgScale * zoomScale * dpr;
    const centerX = (pageData.imgXOffset + effWidth * pageData.imgScale / 2) * zoomScale * dpr;
    const centerY = (pageData.imgYOffset + effHeight * pageData.imgScale / 2) * zoomScale * dpr;
    
    bgCtx.save();
    bgCtx.translate(centerX, centerY);
    bgCtx.rotate((rotation * Math.PI) / 180);
    bgCtx.drawImage(img, - (img.width * scale) / 2, - (img.height * scale) / 2, img.width * scale, img.height * scale);
    bgCtx.restore();
}

function rotateCurrentPage(delta = 90) {
    const tab = getActiveTab();
    if (!tab) return;
    
    const pageNum = tab.currentPage || 1;
    let pageData = tab.pages[pageNum];
    if (!pageData) {
        pageData = {
            elements: [],
            textboxes: [],
            backgroundType: 'blank',
            rotation: 0,
            undoStack: [],
            redoStack: []
        };
        tab.pages[pageNum] = pageData;
    }
    
    pageData.rotation = (((pageData.rotation || 0) + delta) % 360 + 360) % 360;
    
    // Reset cached scales and offsets to adapt to new landscape/portrait dimensions
    pageData.pdfScale = null;
    pageData.pdfXOffset = null;
    pageData.pdfYOffset = null;
    pageData.imgScale = null;
    pageData.imgXOffset = null;
    pageData.imgYOffset = null;
    
    renderCurrentPage();
    
    if (isThumbnailsPanelOpen) {
        renderThumbnails();
    }
    
    debouncedSaveWhiteboard();
}

// --- THUMBNAILS PANEL CONTROLLER ---
function toggleThumbnailsPanel() {
    const sidebar = document.getElementById('pdf-thumbnails-sidebar');
    if (!sidebar) return;
    
    isThumbnailsPanelOpen = !isThumbnailsPanelOpen;
    
    if (isThumbnailsPanelOpen) {
        sidebar.style.width = '240px';
        renderThumbnails();
    } else {
        sidebar.style.width = '0px';
    }
    
    // Re-adjust canvas width after panel animation finishes
    setTimeout(resizeCanvas, 350);
}

function renderThumbnails() {
    const container = document.getElementById('pdf-thumbnails-container');
    if (!container) return;
    
    container.innerHTML = '';
    
    const tab = getActiveTab();
    if (!tab) return;
    
    for (let pageNum = 1; pageNum <= tab.totalPages; pageNum++) {
        const card = document.createElement('div');
        card.className = `pdf-thumbnail-card ${pageNum === tab.currentPage ? 'active' : ''}`;
        card.id = `thumbnail-card-${pageNum}`;
        card.addEventListener('click', () => {
            saveActiveTabTextboxes();
            tab.currentPage = pageNum;
            selectedElement = null;
            renderCurrentPage();
        });
        
        const canvas = document.createElement('canvas');
        card.appendChild(canvas);
        
        const label = document.createElement('span');
        label.className = 'text-[10px] font-mono font-bold text-neutral-500 mt-1';
        label.textContent = `Page ${pageNum}`;
        card.appendChild(label);
        
        container.appendChild(card);
        
        if (tab.type === 'pdf' && tab.pdfDoc) {
            renderPdfThumbnail(tab.pdfDoc, pageNum, canvas);
        } else {
            renderWhiteboardThumbnail(pageNum, canvas);
        }
    }
}

async function renderPdfThumbnail(pdf, pageNum, canvas) {
    try {
        const tab = getActiveTab();
        const pageData = (tab && tab.pages) ? tab.pages[pageNum] : null;
        const rotation = (pageData && pageData.rotation) ? pageData.rotation : 0;
        
        const page = await pdf.getPage(pageNum);
        const totalRotation = ((page.rotate || 0) + rotation) % 360;
        const ctx = canvas.getContext('2d');
        const viewport = page.getViewport({ scale: 0.18, rotation: totalRotation });
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        canvas.style.width = '100%';
        canvas.style.height = 'auto';
        
        await page.render({ canvasContext: ctx, viewport: viewport }).promise;
    } catch (err) {
        console.error("Error rendering PDF thumbnail:", pageNum, err);
    }
}

function renderWhiteboardThumbnail(pageNum, canvas) {
    const ctx = canvas.getContext('2d');
    canvas.width = 120;
    canvas.height = 90;
    canvas.style.width = '100%';
    canvas.style.height = 'auto';
    
    const tab = getActiveTab();
    const pageData = tab ? tab.pages[pageNum] : null;
    const bgType = pageData ? pageData.backgroundType : 'blank';
    const rotation = (pageData && pageData.rotation) ? pageData.rotation : 0;
    
    if (bgType === 'blackboard') {
        ctx.fillStyle = '#1b2621';
    } else if (bgType === 'seyes' || bgType === 'grid') {
        ctx.fillStyle = '#f7fafc';
    } else {
        ctx.fillStyle = '#ffffff';
    }
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    
    // Dessiner l'image d'arrière-plan si présente avec rotation
    if (pageData && pageData.bgImage) {
        const img = pageData.bgImage;
        const isRotated90or270 = (rotation === 90 || rotation === 270);
        const effW = isRotated90or270 ? img.height : img.width;
        const effH = isRotated90or270 ? img.width : img.height;
        const scaleX = canvas.width / effW;
        const scaleY = canvas.height / effH;
        const scale = Math.min(scaleX, scaleY);
        
        ctx.save();
        ctx.translate(canvas.width / 2, canvas.height / 2);
        ctx.rotate((rotation * Math.PI) / 180);
        ctx.drawImage(img, - (img.width * scale) / 2, - (img.height * scale) / 2, img.width * scale, img.height * scale);
        ctx.restore();
    }
    
    // Draw simple background guides
    if (bgType === 'grid') {
        ctx.strokeStyle = '#93c5fd';
        ctx.lineWidth = 0.5;
        for (let x = 0; x < canvas.width; x += 15) {
            ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, canvas.height); ctx.stroke();
        }
        for (let y = 0; y < canvas.height; y += 15) {
            ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(canvas.width, y); ctx.stroke();
        }
    } else if (bgType === 'seyes') {
        ctx.strokeStyle = '#bae6fd';
        ctx.lineWidth = 0.5;
        for (let y = 0; y < canvas.height; y += 5.4) {
            ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(canvas.width, y); ctx.stroke();
        }
    }
    
    // Draw elements
    if (pageData && pageData.elements) {
        ctx.save();
        const container = document.getElementById('whiteboard-viewport');
        const viewW = container ? container.clientWidth : 800;
        const scale = canvas.width / (viewW || 800);
        ctx.scale(scale, scale);
        
        pageData.elements.forEach(el => {
            ctx.beginPath();
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            
            if (el.type === 'stroke') {
                ctx.strokeStyle = el.color;
                ctx.lineWidth = el.width;
                if (el.tool === 'highlighter') {
                    ctx.globalAlpha = 0.45;
                } else if (el.tool === 'eraser') {
                    ctx.globalAlpha = 1.0;
                    ctx.strokeStyle = '#ffffff'; // render white for erase preview in thumbnail
                } else {
                    ctx.globalAlpha = 1.0;
                }
                const pts = el.points;
                if (pts.length > 0) {
                    ctx.moveTo(pts[0].x, pts[0].y);
                    for (let i = 1; i < pts.length; i++) {
                        ctx.lineTo(pts[i].x, pts[i].y);
                    }
                    ctx.stroke();
                }
            } else if (el.type === 'shape') {
                ctx.globalAlpha = 1.0;
                drawVectorElement(ctx, el);
            }
        });
        ctx.restore();
    }
}

function updateActiveThumbnailHighlight() {
    const tab = getActiveTab();
    if (!tab) return;
    
    document.querySelectorAll('.pdf-thumbnail-card').forEach(card => {
        const pageNum = parseInt(card.id.replace('thumbnail-card-', ''));
        if (pageNum === tab.currentPage) {
            card.classList.add('active');
            card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        } else {
            card.classList.remove('active');
        }
    });
}

function cloneVectorElements(elements) {
    if (!elements) return [];
    return elements.map(el => {
        if (el.points) {
            return { ...el, points: el.points.map(p => ({ x: p.x, y: p.y, time: p.time })) };
        }
        return { ...el };
    });
}

// --- UNDO / REDO HISTORY ---
// Chaque étape d'historique contient les tracés et, pour les actions sur les zones de texte /
// post-its / images (création, suppression, modification), l'état de ces zones (withTextboxes).
function makeUndoSnapshot(tab, withTextboxes, textboxesOverride) {
    const pageData = tab.pages[tab.currentPage];
    const snap = { elements: cloneVectorElements(pageData.elements), withTextboxes: !!withTextboxes };
    if (withTextboxes) {
        snap.textboxes = textboxesOverride
            ? textboxesOverride.map(tb => ({ ...tb }))
            : collectTextboxItems(tab, tab.currentPage);
    }
    return snap;
}

function applyUndoSnapshot(tab, snap) {
    const pageData = tab.pages[tab.currentPage];
    // Compatibilité : anciennes étapes = simple tableau de tracés
    if (Array.isArray(snap)) {
        pageData.elements = snap;
        return;
    }
    pageData.elements = snap.elements || [];
    if (snap.withTextboxes && snap.textboxes) {
        pageData.textboxes = snap.textboxes.map(tb => ({ ...tb }));
        hideTextboxToolbar();
        restoreActiveTabTextboxes();
    }
}

function saveStateToUndo(withTextboxes = false, textboxesOverride = null) {
    const tab = getActiveTab();
    if (!tab) return;
    const pageData = tab.pages[tab.currentPage];
    if (!pageData) return;
    
    if (!pageData.undoStack) pageData.undoStack = [];
    
    // Save fast cloned elements state (+ zones de texte si nécessaire)
    pageData.undoStack.push(makeUndoSnapshot(tab, withTextboxes, textboxesOverride));
    
    if (pageData.undoStack.length > maxHistorySteps) {
        pageData.undoStack.shift();
    }
    
    // Clear redo history
    pageData.redoStack = [];
}

function undo() {
    const tab = getActiveTab();
    if (!tab) return;
    const pageData = tab.pages[tab.currentPage];
    if (!pageData || !pageData.undoStack || pageData.undoStack.length === 0) return;
    
    if (!pageData.redoStack) pageData.redoStack = [];
    
    const snap = pageData.undoStack.pop();
    const withTb = !Array.isArray(snap) && snap.withTextboxes;
    pageData.redoStack.push(makeUndoSnapshot(tab, withTb));
    applyUndoSnapshot(tab, snap);
    
    selectedElement = null;
    redrawDrawingCanvas();
    debouncedSaveWhiteboard();
    
    if (isThumbnailsPanelOpen) {
        renderThumbnails();
    }
}

function redo() {
    const tab = getActiveTab();
    if (!tab) return;
    const pageData = tab.pages[tab.currentPage];
    if (!pageData || !pageData.redoStack || pageData.redoStack.length === 0) return;
    
    if (!pageData.undoStack) pageData.undoStack = [];
    
    const snap = pageData.redoStack.pop();
    const withTb = !Array.isArray(snap) && snap.withTextboxes;
    pageData.undoStack.push(makeUndoSnapshot(tab, withTb));
    applyUndoSnapshot(tab, snap);
    
    selectedElement = null;
    redrawDrawingCanvas();
    debouncedSaveWhiteboard();
    
    if (isThumbnailsPanelOpen) {
        renderThumbnails();
    }
}

// --- BURGER MENU ACTIONS ---
function toggleBurgerMenu() {
    const menu = document.getElementById('burger-popup-menu');
    if (menu) {
        menu.classList.toggle('hidden');
    }
}

// Global click listener to close popups
window.addEventListener('click', (e) => {
    // Close shape select popup if click was outside tool-btn-shape
    const shapePopup = document.getElementById('shape-select-container');
    const shapeBtn = document.getElementById('tool-btn-shape');
    if (shapePopup && shapeBtn && !shapePopup.contains(e.target) && !shapeBtn.contains(e.target)) {
        shapePopup.classList.add('hidden');
    }
    
    // Close tools popup if click was outside tool-btn-tools
    const toolsPopup = document.getElementById('tools-menu-container');
    const toolsBtn = document.getElementById('tool-btn-tools');
    if (toolsPopup && toolsBtn && !toolsPopup.contains(e.target) && !toolsBtn.contains(e.target)) {
        toolsPopup.classList.add('hidden');
    }
});

function closeBurgerMenu() {
    const menu = document.getElementById('burger-popup-menu');
    if (menu) {
        menu.classList.add('hidden');
    }
}

function clearCurrentTab() {
    const tab = getActiveTab();
    if (!tab) return;
    
    if (confirm("Voulez-vous effacer tous vos tracés et textes sur cette page ?")) {
        saveStateToUndo(true);
        const pageData = tab.pages[tab.currentPage];
        if (pageData) {
            pageData.elements = [];
            pageData.textboxes = [];
        }
        
        const layer = document.getElementById('annotations-layer');
        if (layer) layer.innerHTML = '';
        const imgLayer = document.getElementById('images-layer');
        if (imgLayer) imgLayer.innerHTML = '';
        
        selectedElement = null;
        deselectAllImages();
        renderCurrentPage();
        
        if (isThumbnailsPanelOpen) {
            renderThumbnails();
        }
    }
}

function exportCurrentTab() {
    const tab = getActiveTab();
    if (!tab) return;
    
    const dCanvas = document.getElementById('drawing-canvas');
    const bgCanvas = document.getElementById('bg-canvas');
    const container = document.getElementById('whiteboard-viewport');
    
    if (!dCanvas || !bgCanvas || !container) return;
    
    const w = container.clientWidth;
    const h = container.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    
    const tempCanvas = document.createElement('canvas');
    tempCanvas.width = w * dpr;
    tempCanvas.height = h * dpr;
    const tempCtx = tempCanvas.getContext('2d');
    
    const pageNum = tab.currentPage;
    const pageData = tab.pages[pageNum];
    const bgType = pageData ? pageData.backgroundType : 'blank';
    
    // 1. Draw CSS Background Pattern (scaled by DPR only, no zoomScale)
    tempCtx.save();
    tempCtx.scale(dpr, dpr);
    
    if (bgType === 'blackboard') {
        tempCtx.fillStyle = '#1b2621';
        tempCtx.fillRect(0, 0, w, h);
        
        tempCtx.fillStyle = 'rgba(255,255,255,0.015)';
        for (let j = 0; j < h; j += 40) {
            for (let i = 0; i < w; i += 40) {
                tempCtx.fillRect(i, j, 40, 40);
            }
        }
    } else if (bgType === 'seyes') {
        tempCtx.fillStyle = '#ffffff';
        tempCtx.fillRect(0, 0, w, h);
        
        tempCtx.lineWidth = 1;
        tempCtx.strokeStyle = '#ef4444';
        tempCtx.beginPath();
        tempCtx.moveTo(120, 0);
        tempCtx.lineTo(120, h);
        tempCtx.stroke();
        
        for (let y = 0; y < h; y += 13.5) {
            const isMajor = (Math.round(y * 10) % 540 === 0);
            tempCtx.strokeStyle = isMajor ? '#818cf8' : '#bae6fd';
            tempCtx.lineWidth = isMajor ? 2.0 : 0.8;
            tempCtx.beginPath();
            tempCtx.moveTo(0, y);
            tempCtx.lineTo(w, y);
            tempCtx.stroke();
        }
    } else if (bgType === 'grid') {
        tempCtx.fillStyle = '#fcfdfd';
        tempCtx.fillRect(0, 0, w, h);
        
        tempCtx.lineWidth = 2.0;
        tempCtx.strokeStyle = '#fca5a5';
        tempCtx.beginPath();
        tempCtx.moveTo(100, 0);
        tempCtx.lineTo(100, h);
        tempCtx.stroke();
        
        tempCtx.lineWidth = 1.0;
        tempCtx.strokeStyle = '#93c5fd';
        for (let x = 0; x < w; x += 40) {
            tempCtx.beginPath(); tempCtx.moveTo(x, 0); tempCtx.lineTo(x, h); tempCtx.stroke();
        }
        for (let y = 0; y < h; y += 40) {
            tempCtx.beginPath(); tempCtx.moveTo(0, y); tempCtx.lineTo(w, y); tempCtx.stroke();
        }
    } else if (bgType === 'music') {
        tempCtx.fillStyle = '#ffffff';
        tempCtx.fillRect(0, 0, w, h);
        
        tempCtx.lineWidth = 1.0;
        tempCtx.strokeStyle = '#334155';
        for (let offset = 0; offset < h; offset += 160) {
            for (let i = 0; i < 5; i++) {
                const y = offset + 40 + (i * 10);
                if (y < h) {
                    tempCtx.beginPath(); tempCtx.moveTo(0, y); tempCtx.lineTo(w, y); tempCtx.stroke();
                }
            }
        }
    } else {
        tempCtx.fillStyle = '#ffffff';
        tempCtx.fillRect(0, 0, w, h);
    }
    tempCtx.restore();
    
    // 2. Draw background canvas scaled down back to 1x
    tempCtx.drawImage(bgCanvas, 0, 0, bgCanvas.width, bgCanvas.height, 0, 0, w * dpr, h * dpr);
    
    // 2.5 Draw movable images from images-layer
    tempCtx.save();
    tempCtx.scale(dpr, dpr);
    const movableImgs = document.querySelectorAll('.movable-image-box');
    movableImgs.forEach(box => {
        const x = parseFloat(box.dataset.x) || 0;
        const y = parseFloat(box.dataset.y) || 0;
        const w = parseFloat(box.dataset.w) || 100;
        const h = parseFloat(box.dataset.h) || 100;
        const img = box.querySelector('img');
        if (img && img.complete && img.naturalWidth > 0) {
            try {
                tempCtx.drawImage(img, x, y, w, h);
            } catch (err) {
                console.warn("Could not draw movable image to export canvas:", err);
            }
        }
    });
    tempCtx.restore();
    
    // 3. Draw drawing canvas scaled down back to 1x
    tempCtx.drawImage(dCanvas, 0, 0, dCanvas.width, dCanvas.height, 0, 0, w * dpr, h * dpr);
    
    // 4. Draw textbox DOM layer at 1x scale
    tempCtx.save();
    tempCtx.scale(dpr, dpr);
    const textBoxes = document.querySelectorAll('.text-box');
    textBoxes.forEach(el => {
        const isPostItBox = el.dataset.isPostIt === 'true';
        const x = parseFloat(el.dataset.x) + (isPostItBox ? 16.5 : 4);
        const y = parseFloat(el.dataset.y) + (isPostItBox ? 28 : 22 - 0.15 * (parseFloat(el.dataset.fontSize) || 12));
        const contentNode = el.querySelector('.text-content-node');
        const text = contentNode ? contentNode.textContent : el.textContent.replace('✕', '').trim();
        const fontSize = parseFloat(el.dataset.fontSize) || 12;
        const color = el.dataset.color || '#4f46e5';
        const underline = el.dataset.underline === 'true';
        
        if (text && text !== "Écrivez ici...") {
            const lines = text.split('\n');
            const rot = parseFloat(el.dataset.rotation) || 0;
            tempCtx.save();
            if (rot) {
                const ox = parseFloat(el.dataset.x);
                const oy = parseFloat(el.dataset.y) + (isPostItBox ? 12.5 + 0.75 * fontSize : 2 + 0.6 * fontSize);
                tempCtx.translate(ox, oy);
                tempCtx.rotate(rot * Math.PI / 180);
                tempCtx.translate(-ox, -oy);
            }
            tempCtx.font = `bold ${fontSize}px Arial, sans-serif`;
            tempCtx.fillStyle = bgType === 'blackboard' ? '#ffffff' : color;
            
            lines.forEach((lineText, index) => {
                const lineY = y + index * (fontSize * 1.25);
                tempCtx.fillText(lineText, x, lineY);
                
                if (underline) {
                    const width = tempCtx.measureText(lineText).width;
                    tempCtx.strokeStyle = tempCtx.fillStyle;
                    tempCtx.lineWidth = Math.max(1, fontSize / 15);
                    tempCtx.beginPath();
                    tempCtx.moveTo(x, lineY + 4);
                    tempCtx.lineTo(x + width, lineY + 4);
                    tempCtx.stroke();
                }
            });
            tempCtx.restore();
        }
    });
    tempCtx.restore();
    
    // Download trigger
    const link = document.createElement('a');
    link.download = `${tab.name}-page-${pageNum}-${new Date().toISOString().slice(0, 10)}.png`;
    link.href = tempCanvas.toDataURL('image/png');
    link.click();
}

// --- ARISTO / COMPASS DRAWING INTEGRATION ---
window.drawCompassArc = function(centerX, centerY, radius, startAngle, endAngle) {
    const tab = getActiveTab();
    if (!tab) return;
    const pageData = tab.pages[tab.currentPage];
    if (!pageData) return;
    
    // Convert circle coordinates and radius from visual space back to 1x coordinate space
    const xCenter = centerX / zoomScale;
    const yCenter = centerY / zoomScale;
    const r = radius / zoomScale;
    
    const now = Date.now();
    if (!activeCompassStroke || (now - lastCompassTime > 500)) {
        saveStateToUndo();
        activeCompassStroke = {
            type: 'stroke',
            tool: 'pen',
            color: strokeColor,
            width: 1.5,
            points: []
        };
        pageData.elements.push(activeCompassStroke);
    }
    
    lastCompassTime = now;
    
    // Interpolate points along the compass arc to construct a vector stroke
    const steps = Math.max(2, Math.ceil(Math.abs(endAngle - startAngle) * 180 / Math.PI / 2));
    const stepSize = (endAngle - startAngle) / steps;
    
    for (let i = 0; i <= steps; i++) {
        const theta = startAngle + i * stepSize;
        const x = xCenter + r * Math.cos(theta);
        const y = yCenter + r * Math.sin(theta);
        
        const pts = activeCompassStroke.points;
        if (pts.length === 0 || Math.hypot(x - pts[pts.length - 1].x, y - pts[pts.length - 1].y) > 0.5) {
            pts.push({ x, y });
        }
    }
    
    redrawDrawingCanvas();
    debouncedSaveWhiteboard();
};

// Global exports for inline HTML onclick/onchange handlers
window.zoomIn = zoomIn;
window.zoomOut = zoomOut;
window.changeActiveTextboxSize = changeActiveTextboxSize;
window.toggleActiveTextboxUnderline = toggleActiveTextboxUnderline;
window.changeActiveTextboxColor = changeActiveTextboxColor;
window.addWhiteboardPage = addWhiteboardPage;
window.toggleToolsMenu = toggleToolsMenu;
window.triggerToolAction = triggerToolAction;

// --- DYNAMIC CROP AND IMAGE ANNOTATIONS ---
function createMovableImage(x, y, w, h, src, imageId = null) {
    const layer = document.getElementById('images-layer') || document.getElementById('annotations-layer');
    if (!layer) return;
    
    const imgBox = document.createElement('div');
    imgBox.className = 'movable-image-box';
    imgBox.style.left = `${x * zoomScale}px`;
    imgBox.style.top = `${y * zoomScale}px`;
    imgBox.style.width = `${w * zoomScale}px`;
    imgBox.style.height = `${h * zoomScale}px`;
    
    // Save 1x coordinates
    imgBox.dataset.x = x;
    imgBox.dataset.y = y;
    imgBox.dataset.w = w;
    imgBox.dataset.h = h;
    imgBox.dataset.src = src;
    imgBox.dataset.type = 'image';
    if (imageId) {
        imgBox.dataset.imageId = imageId;
    }
    
    // 4 Corner resize handles
    ['nw', 'ne', 'sw', 'se'].forEach(pos => {
        const handle = document.createElement('div');
        handle.className = `resize-handle resize-handle-${pos}`;
        handle.dataset.handle = pos;
        imgBox.appendChild(handle);
    });
    
    // Delete button
    const deleteBtn = document.createElement('button');
    deleteBtn.className = 'image-delete-btn';
    deleteBtn.innerHTML = '✕';
    deleteBtn.title = "Supprimer cette image";
    deleteBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        saveStateToUndo(true);
        if (selectedImage === imgBox) selectedImage = null;
        imgBox.remove();
        saveActiveTabTextboxes();
    });
    imgBox.appendChild(deleteBtn);
    
    // Image element
    const img = document.createElement('img');
    img.src = src;
    img.className = 'w-full h-full object-contain pointer-events-none select-none';
    imgBox.appendChild(img);
    
    layer.appendChild(imgBox);
}

function cropWhiteboardArea(x1, y1, x2, y2, clipPoints) {
    const dpr = window.devicePixelRatio || 1;
    
    // Bounds in 1x space
    const rx = Math.min(x1, x2);
    const ry = Math.min(y1, y2);
    const rw = Math.abs(x2 - x1);
    const rh = Math.abs(y2 - y1);
    
    if (rw < 10 || rh < 10) return;
    
    const bgCanvas = document.getElementById('bg-canvas');
    const drawingCanvas = document.getElementById('drawing-canvas');
    
    // Determine canvas physical bounds
    const srcWidth = bgCanvas ? bgCanvas.width : (drawingCanvas ? drawingCanvas.width : 3000);
    const srcHeight = bgCanvas ? bgCanvas.height : (drawingCanvas ? drawingCanvas.height : 2000);
    
    // Scaled target bounds
    const sx = rx * zoomScale * dpr;
    const sy = ry * zoomScale * dpr;
    const sw = rw * zoomScale * dpr;
    const sh = rh * zoomScale * dpr;
    
    // Clamp coordinates to stay inside the source canvas boundaries (crucial for WebKit/Safari stability)
    const sLeft = Math.max(0, Math.min(srcWidth, sx));
    const sTop = Math.max(0, Math.min(srcHeight, sy));
    const sRight = Math.max(0, Math.min(srcWidth, sx + sw));
    const sBottom = Math.max(0, Math.min(srcHeight, sy + sh));
    
    const sWidth = sRight - sLeft;
    const sHeight = sBottom - sTop;
    
    if (sWidth <= 0 || sHeight <= 0) return;
    
    // Offset inside the cropped canvas (in case top/left was clamped)
    const dx = sLeft - sx;
    const dy = sTop - sy;
    
    const tempCanvas = document.createElement('canvas');
    tempCanvas.width = sw;
    tempCanvas.height = sh;
    const tempCtx = tempCanvas.getContext('2d');
    
    // Découpe non rectangulaire : tout ce qui est hors du contour devient transparent
    if (clipPoints && clipPoints.length >= 3) {
        tempCtx.beginPath();
        clipPoints.forEach((p, i) => {
            const px = (p.x - rx) * zoomScale * dpr;
            const py = (p.y - ry) * zoomScale * dpr;
            if (i === 0) tempCtx.moveTo(px, py); else tempCtx.lineTo(px, py);
        });
        tempCtx.closePath();
        tempCtx.clip();
    }
    
    // Draw background layer (PDF)
    if (bgCanvas) {
        tempCtx.drawImage(bgCanvas, sLeft, sTop, sWidth, sHeight, dx, dy, sWidth, sHeight);
    }
    
    // Draw drawings layer
    if (drawingCanvas) {
        tempCtx.drawImage(drawingCanvas, sLeft, sTop, sWidth, sHeight, dx, dy, sWidth, sHeight);
    }
    
    const dataUrl = tempCanvas.toDataURL('image/png');
    createMovableImage(rx, ry, rw, rh, dataUrl);
    saveActiveTabTextboxes();
    
    // Switch tool to select so it can be dragged immediately
    setWhiteboardTool('select');
}

// --- TOOLS POP OVER MENU ACTIONS ---
function toggleToolsMenu(e) {
    if (e) e.stopPropagation();
    const menu = document.getElementById('tools-menu-container');
    if (menu) {
        menu.classList.toggle('hidden');
    }
    // Close other popups
    const shapeContainer = document.getElementById('shape-select-container');
    if (shapeContainer) {
        shapeContainer.classList.add('hidden');
    }
}

function triggerToolAction(actionName) {
    const menu = document.getElementById('tools-menu-container');
    if (menu) {
        menu.classList.add('hidden');
    }
    
    if (actionName === 'aristo' || actionName === 'compass' || actionName === 'timer' || actionName === 'fractions' || actionName === 'abaque' || actionName === 'horloge') {
        if (typeof toggleWidget === 'function') {
            toggleWidget(actionName);
        }
    } else if (actionName === 'scissors') {
        setWhiteboardTool('scissors');
    } else if (actionName === 'postit') {
        const viewport = document.getElementById('whiteboard-viewport');
        const scrollLeft = viewport ? viewport.scrollLeft : 0;
        const scrollTop = viewport ? viewport.scrollTop : 0;
        const clientWidth = viewport ? viewport.clientWidth : window.innerWidth;
        const clientHeight = viewport ? viewport.clientHeight : window.innerHeight;
        
        // Center the post-it notes in 1x coordinates relative to viewport
        const x = (scrollLeft + clientWidth / 2 - 70) / zoomScale;
        const y = (scrollTop + clientHeight / 2 - 50) / zoomScale;
        
        saveStateToUndo(true);
        createTextbox(x, y, "", 10, false, '#1e293b', true);
        saveActiveTabTextboxes();
    }
}

// --- ZOOM & ERASER EXTRA HELPERS ---
function applyZoom(newScale, viewportX, viewportY) {
    const container = document.getElementById('whiteboard-viewport');
    if (!container) return;
    
    const oldScale = zoomScale;
    const targetScale = Math.max(0.5, Math.min(4.0, newScale));
    if (targetScale === oldScale) return;
    
    const scrollLeft = container.scrollLeft;
    const scrollTop = container.scrollTop;
    
    zoomScale = parseFloat(targetScale.toFixed(2));
    updateZoomUI();
    
    // L'équerre et le compas restent posés au même endroit de la feuille (position et taille suivent le zoom)
    scaleAristoWithZoom(zoomScale / oldScale);
    scaleCompassWithZoom(zoomScale / oldScale);
    
    const newScrollLeft = (scrollLeft + viewportX) * (zoomScale / oldScale) - viewportX;
    const newScrollTop = (scrollTop + viewportY) * (zoomScale / oldScale) - viewportY;
    
    container.scrollLeft = newScrollLeft;
    container.scrollTop = newScrollTop;
}

function scaleAristoWithZoom(ratio) {
    const el = document.getElementById('floating-widget-aristo');
    if (!el || !isFinite(ratio) || ratio === 1) return;
    const left = parseFloat(el.style.left) || 0;
    const top = parseFloat(el.style.top) || 0;
    const width = parseFloat(el.style.width) || el.offsetWidth || 250;
    const newWidth = width * ratio;
    el.style.left = (left * ratio) + 'px';
    el.style.top = (top * ratio) + 'px';
    el.style.width = newWidth + 'px';
    el.style.height = (newWidth / 2) + 'px';
    const slider = el.querySelector('input[type="range"]');
    if (slider) slider.value = Math.round(newWidth);
}

function scaleCompassWithZoom(ratio) {
    const el = document.getElementById('floating-widget-compass');
    if (!el || !isFinite(ratio) || ratio === 1) return;
    const left = parseFloat(el.style.left) || 0;
    const top = parseFloat(el.style.top) || 0;
    const width = parseFloat(el.style.width) || el.offsetWidth || 130;
    const newWidth = width * ratio;
    el.style.left = (left * ratio) + 'px';
    el.style.top = (top * ratio) + 'px';
    el.style.width = newWidth + 'px';
    el.style.height = (newWidth * 1.3) + 'px';
    const slider = el.querySelector('input[type="range"]');
    if (slider) slider.value = Math.round(newWidth);
    if (typeof renderCompassState === 'function') renderCompassState();
}

function setEraserSize(val) {
    eraserSize = parseInt(val, 10) || 15;
    localStorage.setItem('tbi_eraser_size', eraserSize);
}

function initEraserCursor() {
    let preview = document.getElementById('eraser-cursor-preview');
    if (!preview) {
        preview = document.createElement('div');
        preview.id = 'eraser-cursor-preview';
        document.body.appendChild(preview);
    }
}

function getRgbaColor(hex, opacity) {
    if (!hex) return `rgba(0, 0, 0, ${opacity})`;
    let cleanHex = hex.replace('#', '');
    if (cleanHex.length === 3) {
        cleanHex = cleanHex[0] + cleanHex[0] + cleanHex[1] + cleanHex[1] + cleanHex[2] + cleanHex[2];
    }
    const r = parseInt(cleanHex.substring(0, 2), 16) || 0;
    const g = parseInt(cleanHex.substring(2, 4), 16) || 0;
    const b = parseInt(cleanHex.substring(4, 6), 16) || 0;
    return `rgba(${r}, ${g}, ${b}, ${opacity})`;
}

// --- FORMES : PANNEAU DE CHOIX (types, contour, fond) ---
const SHAPE_GROUPS = [
    { label: 'Lignes & courbes', items: [['line', 'Segment'], ['arrow', 'Flèche'], ['circle', 'Cercle'], ['ellipse', 'Ellipse']] },
    { label: 'Triangles', items: [['triangle', 'Triangle isocèle'], ['triangle_eq', 'Triangle équilatéral'], ['triangle_right', 'Triangle rectangle']] },
    { label: 'Quadrilatères', items: [['square', 'Carré'], ['rect', 'Rectangle'], ['rhombus', 'Losange'], ['parallelogram', 'Parallélogramme'], ['trapezoid', 'Trapèze isocèle'], ['trapezoid_right', 'Trapèze rectangle'], ['kite', 'Cerf-volant']] },
    { label: 'Polygones', items: [['pentagon', 'Pentagone'], ['hexagon', 'Hexagone'], ['octagon', 'Octogone'], ['star', 'Étoile'], ['polygon', 'Polygone libre']] }
];
const SHAPE_STROKE_COLORS = ['#1e293b', '#ef4444', '#3b82f6', '#22c55e', '#eab308', '#f97316', '#a855f7', '#ec4899'];
const SHAPE_FILL_COLORS = ['#1e293b', '#ef4444', '#3b82f6', '#22c55e', '#facc15', '#f97316', '#a855f7', '#ec4899', '#ffffff'];
const SHAPE_WIDTHS = [2, 4, 7];

function getShapeLabel(type) {
    for (const g of SHAPE_GROUPS) {
        for (const it of g.items) if (it[0] === type) return it[1];
    }
    return '';
}

function shapeIconSvg(type) {
    const open = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">';
    if (type === 'line') return open + '<line x1="4" y1="20" x2="20" y2="4"/></svg>';
    if (type === 'arrow') return open + '<line x1="4" y1="20" x2="19" y2="5"/><polyline points="10,5 19,5 19,14"/></svg>';
    if (type === 'circle') return open + '<circle cx="12" cy="12" r="8.5"/></svg>';
    if (type === 'ellipse') return open + '<ellipse cx="12" cy="12" rx="10" ry="6"/></svg>';
    if (type === 'polygon') {
        return open + '<polygon points="4,17 7,5 17,7 20,15 11,20"/>' +
            '<circle cx="4" cy="17" r="1.6" fill="currentColor"/><circle cx="7" cy="5" r="1.6" fill="currentColor"/>' +
            '<circle cx="17" cy="7" r="1.6" fill="currentColor"/><circle cx="20" cy="15" r="1.6" fill="currentColor"/>' +
            '<circle cx="11" cy="20" r="1.6" fill="currentColor"/></svg>';
    }
    const tpl = getShapeTemplate(type);
    if (!tpl) return open + '</svg>';
    const ratio = getShapeRatio(type);
    let w = 18, h;
    if (ratio) h = 18 * ratio;
    else if (type === 'rect' || type === 'parallelogram' || type === 'trapezoid' || type === 'trapezoid_right') h = 12;
    else h = 16;
    if (h > 18) { w = w * 18 / h; h = 18; }
    const ox = 12 - w / 2, oy = 12 - h / 2;
    const pts = tpl.map(([u, v]) => `${(ox + u * w).toFixed(1)},${(oy + v * h).toFixed(1)}`).join(' ');
    return open + `<polygon points="${pts}"/></svg>`;
}

function renderShapePanel() {
    const container = document.getElementById('shape-select-container');
    if (!container) return;
    let html = '<div class="shape-panel">';
    SHAPE_GROUPS.forEach(group => {
        html += `<div class="shape-panel-label">${group.label}</div><div class="shape-panel-grid">`;
        group.items.forEach(([type, label]) => {
            html += `<button type="button" onclick="setShapeType('${type}')" id="shape-btn-${type}" class="shape-btn" title="${label}">${shapeIconSvg(type)}</button>`;
        });
        html += '</div>';
    });
    html += '<div id="shape-current-name" class="shape-panel-current"></div>';
    html += '<div id="shape-polygon-hint" class="shape-panel-hint hidden">Touchez pour placer chaque sommet, puis touchez le <b>1er point</b> (ou 2× le dernier) pour fermer la forme.</div>';
    html += '<div class="shape-panel-sep"></div>';

    html += '<div class="shape-panel-row"><span class="shape-panel-row-label">Contour</span><div class="shape-panel-swatches">';
    SHAPE_STROKE_COLORS.forEach(c => {
        html += `<button type="button" class="shape-swatch" data-stroke-color="${c}" style="background:${c}" onclick="setShapeStrokeColor('${c}')" title="Couleur du contour"></button>`;
    });
    html += '</div></div>';

    html += '<div class="shape-panel-row"><span class="shape-panel-row-label">Épaisseur</span><div class="shape-panel-swatches">';
    SHAPE_WIDTHS.forEach(wd => {
        html += `<button type="button" class="shape-width-btn" data-width="${wd}" onclick="setShapeStrokeWidth(${wd})" title="Épaisseur ${wd}"><span style="height:${wd}px"></span></button>`;
    });
    html += '</div></div>';

    html += '<div class="shape-panel-row"><span class="shape-panel-row-label">Fond</span><div class="shape-panel-swatches">';
    html += '<button type="button" class="shape-swatch shape-swatch-none" data-fill-color="none" onclick="setShapeFillColor(null)" title="Fond transparent"></button>';
    SHAPE_FILL_COLORS.forEach(c => {
        html += `<button type="button" class="shape-swatch" data-fill-color="${c}" style="background:${c}" onclick="setShapeFillColor('${c}')" title="Couleur du fond"></button>`;
    });
    html += '</div></div>';

    html += '<div class="shape-panel-row" id="shape-opacity-row"><span class="shape-panel-row-label">Intensité</span><div class="shape-panel-swatches">';
    html += '<button type="button" class="shape-opacity-btn" data-opacity="0.35" onclick="setShapeFillOpacity(0.35)">Léger</button>';
    html += '<button type="button" class="shape-opacity-btn" data-opacity="1" onclick="setShapeFillOpacity(1)">Plein</button>';
    html += '</div></div>';
    html += '</div>';
    container.innerHTML = html;

    updateShapePanelUI();
    document.querySelectorAll('.shape-btn').forEach(btn => {
        btn.classList.toggle('active', btn.id === `shape-btn-${lastShapeType}`);
    });
    updateShapeNameLabel(lastShapeType);
}

function updateShapeNameLabel(type) {
    const nameEl = document.getElementById('shape-current-name');
    if (nameEl) nameEl.textContent = getShapeLabel(type);
    const hint = document.getElementById('shape-polygon-hint');
    if (hint) hint.classList.toggle('hidden', type !== 'polygon');
}

function updateShapePanelUI() {
    document.querySelectorAll('#shape-select-container [data-stroke-color]').forEach(b => {
        b.classList.toggle('active', b.dataset.strokeColor === shapeConfig.color);
    });
    document.querySelectorAll('#shape-select-container [data-fill-color]').forEach(b => {
        const val = b.dataset.fillColor === 'none' ? null : b.dataset.fillColor;
        b.classList.toggle('active', val === shapeConfig.fillColor);
    });
    document.querySelectorAll('#shape-select-container [data-width]').forEach(b => {
        b.classList.toggle('active', parseFloat(b.dataset.width) === shapeConfig.width);
    });
    document.querySelectorAll('#shape-select-container [data-opacity]').forEach(b => {
        b.classList.toggle('active', parseFloat(b.dataset.opacity) === shapeConfig.fillOpacity);
    });
    const opRow = document.getElementById('shape-opacity-row');
    if (opRow) opRow.style.opacity = shapeConfig.fillColor ? '1' : '0.4';
}

function saveShapeConfig() {
    try { localStorage.setItem('tbi_shape_config', JSON.stringify(shapeConfig)); } catch (err) {}
    updateShapePanelUI();
    if (polyDraft && polyDraft.kind === 'shape') renderPolyDraft();
}

function setShapeStrokeColor(color) { shapeConfig.color = color; saveShapeConfig(); }
function setShapeStrokeWidth(width) { shapeConfig.width = width; saveShapeConfig(); }
function setShapeFillColor(color) { shapeConfig.fillColor = color; saveShapeConfig(); }
function setShapeFillOpacity(op) { shapeConfig.fillOpacity = op; saveShapeConfig(); }

// Compatibilité avec l'ancien bouton « pot de peinture »
function toggleFillShapes() {
    setShapeFillColor(shapeConfig.fillColor ? null : shapeConfig.color);
}
window.toggleFillShapes = toggleFillShapes;

// --- CISEAUX : 3 MODES DE DÉCOUPE ---
const SCISSORS_MODES = [
    { mode: 'rect', label: 'Rectangle', hint: 'Glissez pour tracer un rectangle à découper.',
      icon: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="3 2.5"><rect x="3.5" y="5.5" width="17" height="13" rx="1"/></svg>' },
    { mode: 'polygon', label: 'Segments', hint: 'Touchez pour placer chaque point. Touchez le 1er point (ou 2× le dernier) pour découper.',
      icon: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><polygon points="4,18 8,4 19,8 16,20" stroke-dasharray="3 2.5"/><circle cx="4" cy="18" r="1.8" fill="currentColor" stroke="none"/><circle cx="8" cy="4" r="1.8" fill="currentColor" stroke="none"/><circle cx="19" cy="8" r="1.8" fill="currentColor" stroke="none"/><circle cx="16" cy="20" r="1.8" fill="currentColor" stroke="none"/></svg>' },
    { mode: 'lasso', label: 'Main levée', hint: 'Entourez librement la zone à découper sans lever le doigt.',
      icon: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-dasharray="3 2.5"><path d="M7 19c-3-1-4.5-4-3.5-7.5C5 6 10 3.5 15 4.5s6.5 5 5 8.5-6 5-10 4.5"/></svg>' }
];

function renderScissorsPanel() {
    const container = document.getElementById('scissors-mode-container');
    if (!container) return;
    let html = '<div class="scissors-panel-top">';
    html += '<div class="scissors-panel-modes">';
    SCISSORS_MODES.forEach(m => {
        html += `<button type="button" class="scissors-mode-btn" data-mode="${m.mode}" onclick="setScissorsMode('${m.mode}')" title="${m.label}">${m.icon}<span>${m.label}</span></button>`;
    });
    html += '</div>';
    html += '<button type="button" class="scissors-close-btn" onclick="setWhiteboardTool(\'select\')" title="Quitter les ciseaux">✕</button></div>';
    html += '<div id="scissors-mode-hint" class="scissors-panel-hint"></div>';
    container.innerHTML = html;
    setScissorsMode(scissorsMode);
}

function setScissorsMode(mode) {
    if (!SCISSORS_MODES.some(m => m.mode === mode)) mode = 'rect';
    if (polyDraft && polyDraft.kind === 'scissors' && mode !== scissorsMode) {
        polyDraft = null;
        redrawDrawingCanvas();
    }
    scissorsMode = mode;
    try { localStorage.setItem('tbi_scissors_mode', mode); } catch (err) {}
    document.querySelectorAll('.scissors-mode-btn').forEach(b => {
        b.classList.toggle('active', b.dataset.mode === mode);
    });
    const hint = document.getElementById('scissors-mode-hint');
    const info = SCISSORS_MODES.find(m => m.mode === mode);
    if (hint && info) hint.textContent = info.hint;
}

// Aperçu en pointillés d'une découpe (lasso ou segments)
function drawCutPreview(ctx, pts, hover, closed) {
    if (!pts || pts.length === 0) return;
    ctx.save();
    ctx.strokeStyle = '#4f46e5';
    ctx.lineWidth = 2 / zoomScale;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.setLineDash([6 / zoomScale, 6 / zoomScale]);
    const path = hover ? pts.concat([hover]) : pts;
    ctx.beginPath();
    ctx.moveTo(path[0].x, path[0].y);
    for (let i = 1; i < path.length; i++) ctx.lineTo(path[i].x, path[i].y);
    if (path.length >= 3) {
        ctx.save();
        ctx.closePath();
        ctx.fillStyle = 'rgba(79, 70, 229, 0.15)';
        ctx.fill();
        ctx.restore();
    }
    if (closed) ctx.closePath();
    ctx.stroke();
    ctx.restore();
}

// --- TRACÉ POINT PAR POINT (polygone libre & découpe par segments) ---
function handlePolyPointerDown(kind, x, y, canvas, e) {
    if (!polyDraft || polyDraft.kind !== kind) {
        polyDraft = { kind, points: [], hover: null, dragging: false };
    }
    const pts = polyDraft.points;
    if (pts.length > 0) {
        const first = pts[0];
        const last = pts[pts.length - 1];
        const closeTol = 18 / zoomScale;
        const repeatTol = 10 / zoomScale;
        if (pts.length >= 3 && (Math.hypot(x - first.x, y - first.y) <= closeTol || Math.hypot(x - last.x, y - last.y) <= repeatTol)) {
            finishPolyDraft();
            return;
        }
        if (Math.hypot(x - last.x, y - last.y) <= 4 / zoomScale) return; // double appui involontaire
    }
    pts.push({ x, y });
    polyDraft.dragging = true;
    polyDraft.hover = { x, y };
    try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
    renderPolyDraft();
}

function renderPolyDraft() {
    redrawDrawingCanvas();
    if (!polyDraft || polyDraft.points.length === 0) return;
    const drawingCanvas = document.getElementById('drawing-canvas');
    if (!drawingCanvas) return;
    const ctx = drawingCanvas.getContext('2d');
    const pts = polyDraft.points;
    const hover = polyDraft.dragging ? null : polyDraft.hover;

    if (polyDraft.kind === 'scissors') {
        drawCutPreview(ctx, pts, hover, false);
    } else {
        const path = hover ? pts.concat([hover]) : pts;
        ctx.save();
        setupDrawingContext(ctx);
        if (path.length >= 3 && shapeConfig.fillColor) {
            ctx.beginPath();
            ctx.moveTo(path[0].x, path[0].y);
            for (let i = 1; i < path.length; i++) ctx.lineTo(path[i].x, path[i].y);
            ctx.closePath();
            ctx.fillStyle = getRgbaColor(shapeConfig.fillColor, shapeConfig.fillOpacity);
            ctx.fill();
        }
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
        ctx.strokeStyle = shapeConfig.color;
        ctx.lineWidth = shapeConfig.width;
        ctx.stroke();
        if (hover) {
            ctx.beginPath();
            ctx.setLineDash([6 / zoomScale, 6 / zoomScale]);
            ctx.moveTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
            ctx.lineTo(hover.x, hover.y);
            ctx.stroke();
        }
        ctx.restore();
    }

    // Repères des sommets (le 1er devient vert quand on peut fermer)
    ctx.save();
    ctx.setLineDash([]);
    pts.forEach((p, i) => {
        const canClose = (i === 0 && pts.length >= 3);
        ctx.beginPath();
        ctx.arc(p.x, p.y, (canClose ? 9 : 4.5) / zoomScale, 0, 2 * Math.PI);
        ctx.fillStyle = canClose ? 'rgba(34, 197, 94, 0.35)' : '#ffffff';
        ctx.strokeStyle = canClose ? '#16a34a' : '#4f46e5';
        ctx.lineWidth = 2 / zoomScale;
        ctx.fill();
        ctx.stroke();
    });
    ctx.restore();
}

function cancelPolyDraft() {
    polyDraft = null;
    redrawDrawingCanvas();
}

function finishPolyDraft() {
    const draft = polyDraft;
    polyDraft = null;
    if (!draft || draft.points.length < 3) {
        redrawDrawingCanvas();
        return;
    }
    const pts = draft.points.map(p => ({ x: p.x, y: p.y }));
    if (draft.kind === 'scissors') {
        redrawDrawingCanvas();
        cropWhiteboardPolygon(pts);
        return;
    }
    const tab = getActiveTab();
    const pageData = tab ? tab.pages[tab.currentPage] : null;
    if (!pageData) {
        redrawDrawingCanvas();
        return;
    }
    if (!pageData.elements) pageData.elements = [];
    saveStateToUndo();
    pageData.elements.push({
        type: 'shape',
        shapeType: 'polygon',
        points: pts,
        color: shapeConfig.color,
        width: shapeConfig.width,
        fill: false,
        fillColor: shapeConfig.fillColor,
        fillOpacity: shapeConfig.fillOpacity
    });
    redrawDrawingCanvas();
    debouncedSaveWhiteboard();
    if (isThumbnailsPanelOpen) renderThumbnails();
}

// Découpe selon un contour quelconque (lasso ou segments)
function cropWhiteboardPolygon(points) {
    if (!points || points.length < 3) return;
    const box = getPointsBoundingBox(points);
    if (box.w < 10 || box.h < 10) return;
    cropWhiteboardArea(box.x, box.y, box.x + box.w, box.y + box.h, points);
}

// Clavier : Entrée = fermer la forme, Échap = annuler le tracé en cours
window.addEventListener('keydown', (e) => {
    if (!polyDraft) return;
    const ae = document.activeElement;
    if (ae && (ae.contentEditable === 'true' || ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA')) return;
    if (e.key === 'Escape') {
        e.preventDefault();
        cancelPolyDraft();
    } else if (e.key === 'Enter') {
        e.preventDefault();
        finishPolyDraft();
    }
});

function initShapeAndScissorsPanels() {
    renderShapePanel();
    renderScissorsPanel();
}
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initShapeAndScissorsPanels);
} else {
    initShapeAndScissorsPanels();
}
window.rotateCurrentPage = rotateCurrentPage;


