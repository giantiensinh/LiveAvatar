import {
  app,
  BrowserWindow,
  Menu,
  Tray,
  dialog,
  globalShortcut,
  ipcMain,
  nativeImage,
  screen,
  session,
} from 'electron';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type {
  CornerPreset,
  LoadedAvatarFile,
  OverlayConfig,
  PersistedAppConfig,
  WindowMode,
  WindowStateInfo,
} from './types';

const DEFAULT_PORT = 17845;
const EXPRESSIONS = [
  'neutral',
  'smile',
  'shy',
  'surprise',
  'halfLidded',
  'angry',
  'sad',
  'wink',
] as const;

const EXPRESSION_LABELS: Record<(typeof EXPRESSIONS)[number], string> = {
  neutral: '1. Bình thường (Neutral)',
  smile: '2. Cười (Smile)',
  shy: '3. Ngại ngùng (Shy)',
  surprise: '4. Ngạc nhiên (Surprised)',
  halfLidded: '5. Lờ đờ / Jito (Half-lidded)',
  angry: '6. Giận (Angry)',
  sad: '7. Buồn (Sad)',
  wink: '8. Nháy mắt (Wink)',
};

const DEFAULT_OVERLAY: OverlayConfig = {
  corner: 'bottom-right',
  width: 300,
  height: 360,
  marginX: 20,
  marginY: 16,
  customX: null,
  customY: null,
  alwaysOnTop: true,
  positionLocked: false,
  clickThrough: false,
  opacity: 1,
  skipTaskbarInOverlay: true,
};

const DEFAULT_CONFIG: PersistedAppConfig = {
  mode: 'studio',
  studioBounds: { width: 1240, height: 820 },
  overlay: { ...DEFAULT_OVERLAY },
  lastAvatarPath: null,
  recentAvatars: [],
  globalHotkeysEnabled: true,
};

const appRoot = app.isPackaged ? path.dirname(app.getPath('exe')) : process.cwd();
const distDir = path.join(appRoot, 'dist');
const configPath = path.join(app.getPath('userData'), 'liveavatar-config.json');

let config: PersistedAppConfig = loadConfig();
let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let serverPort = DEFAULT_PORT;
let remoteToken = randomBytes(16).toString('hex');
let isQuitting = false;
let isSyncingOverlayBounds = false;

// Current avatar & live state for OBS Browser Source
let currentAvatarName = 'yuki.mavatar';
let currentAvatarBytes: Buffer | null = null;
let latestObsLighting: unknown = null;
let latestObsView: unknown = {
  background: 'transparent',
  fit: 'contain',
  scale: 1,
  offsetX: 0,
  offsetY: 0,
  idle: true,
};
const sseClients = new Set<ServerResponse>();

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Number.isFinite(n) ? n : min));
}

function loadConfig(): PersistedAppConfig {
  try {
    if (existsSync(configPath)) {
      const raw = JSON.parse(readFileSync(configPath, 'utf8')) as Partial<PersistedAppConfig>;
      return {
        mode: raw.mode === 'overlay' ? 'overlay' : 'studio',
        studioBounds: {
          width: clamp(raw.studioBounds?.width ?? 1240, 960, 3840),
          height: clamp(raw.studioBounds?.height ?? 820, 640, 2160),
          ...(typeof raw.studioBounds?.x === 'number' ? { x: raw.studioBounds.x } : {}),
          ...(typeof raw.studioBounds?.y === 'number' ? { y: raw.studioBounds.y } : {}),
        },
        overlay: {
          ...DEFAULT_OVERLAY,
          ...(raw.overlay ?? {}),
          width: clamp(raw.overlay?.width ?? DEFAULT_OVERLAY.width, 160, 900),
          height: clamp(raw.overlay?.height ?? DEFAULT_OVERLAY.height, 180, 1000),
          marginX: clamp(raw.overlay?.marginX ?? DEFAULT_OVERLAY.marginX, 0, 400),
          marginY: clamp(raw.overlay?.marginY ?? DEFAULT_OVERLAY.marginY, 0, 400),
          opacity: clamp(raw.overlay?.opacity ?? DEFAULT_OVERLAY.opacity, 0.3, 1),
        },
        lastAvatarPath: typeof raw.lastAvatarPath === 'string' ? raw.lastAvatarPath : null,
        recentAvatars: Array.isArray(raw.recentAvatars)
          ? raw.recentAvatars.filter((p): p is string => typeof p === 'string').slice(0, 8)
          : [],
        globalHotkeysEnabled: raw.globalHotkeysEnabled !== false,
      };
    }
  } catch {
    // Ignore corrupt config and use defaults
  }
  return structuredClone(DEFAULT_CONFIG);
}

function saveConfig(): void {
  try {
    mkdirSync(path.dirname(configPath), { recursive: true });
    writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8');
  } catch {
    // Ignore disk write issues
  }
}

function recordAvatarPath(filePath: string): void {
  config.lastAvatarPath = filePath;
  config.recentAvatars = [
    filePath,
    ...config.recentAvatars.filter((p) => p.toLowerCase() !== filePath.toLowerCase()),
  ].slice(0, 8);
  saveConfig();
}

function resolveOverlayBounds(overlay: OverlayConfig): Electron.Rectangle {
  const refPoint =
    mainWindow && !mainWindow.isDestroyed()
      ? mainWindow.getBounds()
      : { x: config.studioBounds.x ?? 100, y: config.studioBounds.y ?? 100, width: 300, height: 300 };
  const display = screen.getDisplayMatching({
    x: refPoint.x,
    y: refPoint.y,
    width: Math.max(1, refPoint.width),
    height: Math.max(1, refPoint.height),
  });
  const wa = display.workArea;
  const w = Math.round(clamp(overlay.width, 160, Math.min(900, wa.width)));
  const h = Math.round(clamp(overlay.height, 180, Math.min(1000, wa.height)));
  const mx = Math.round(clamp(overlay.marginX, 0, Math.max(0, wa.width - w)));
  const my = Math.round(clamp(overlay.marginY, 0, Math.max(0, wa.height - h)));

  let x = wa.x + wa.width - w - mx;
  let y = wa.y + wa.height - h - my;

  const corner: CornerPreset = overlay.corner;
  if (corner === 'bottom-left') {
    x = wa.x + mx;
    y = wa.y + wa.height - h - my;
  } else if (corner === 'top-right') {
    x = wa.x + wa.width - w - mx;
    y = wa.y + my;
  } else if (corner === 'top-left') {
    x = wa.x + mx;
    y = wa.y + my;
  } else if (corner === 'custom' && overlay.customX !== null && overlay.customY !== null) {
    x = Math.round(clamp(overlay.customX, wa.x - Math.floor(w * 0.4), wa.x + wa.width - Math.floor(w * 0.6)));
    y = Math.round(clamp(overlay.customY, wa.y - Math.floor(h * 0.2), wa.y + wa.height - Math.floor(h * 0.4)));
  }

  return { x, y, width: w, height: h };
}

function getStateInfo(): WindowStateInfo {
  return {
    mode: config.mode,
    overlay: { ...config.overlay },
    globalHotkeysEnabled: config.globalHotkeysEnabled,
    obsBaseUrl: `http://127.0.0.1:${serverPort}`,
    remoteToken,
    isMaximized: mainWindow ? mainWindow.isMaximized() : false,
  };
}

function broadcastState(): void {
  const info = getStateInfo();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('app:state-changed', info);
  }
  rebuildTrayMenu();
}

function applyWindowMode(mode: WindowMode, resetStudioPos = false): WindowStateInfo {
  config.mode = mode;
  if (!mainWindow || mainWindow.isDestroyed()) {
    saveConfig();
    return getStateInfo();
  }

  isSyncingOverlayBounds = true;
  try {
    if (mode === 'overlay') {
      if (mainWindow.isMaximized()) {
        mainWindow.unmaximize();
      } else {
        const b = mainWindow.getBounds();
        if (b.width >= 800 && b.height >= 500) {
          config.studioBounds = b;
        }
      }
      const bounds = resolveOverlayBounds(config.overlay);
      mainWindow.setMinimumSize(140, 160);
      mainWindow.setResizable(!config.overlay.positionLocked && !config.overlay.clickThrough);
      mainWindow.setBounds(bounds, false);
      mainWindow.setAlwaysOnTop(config.overlay.alwaysOnTop, 'screen-saver');
      mainWindow.setSkipTaskbar(config.overlay.skipTaskbarInOverlay);
      mainWindow.setOpacity(config.overlay.opacity);
      mainWindow.setIgnoreMouseEvents(config.overlay.clickThrough, { forward: false });
    } else {
      mainWindow.setIgnoreMouseEvents(false);
      mainWindow.setAlwaysOnTop(false);
      mainWindow.setSkipTaskbar(false);
      mainWindow.setOpacity(1);
      mainWindow.setResizable(true);
      mainWindow.setMinimumSize(960, 640);
      const sb = config.studioBounds;
      if (resetStudioPos || typeof sb.x !== 'number' || typeof sb.y !== 'number') {
        mainWindow.setSize(sb.width, sb.height, false);
        mainWindow.center();
      } else {
        mainWindow.setBounds({ x: sb.x, y: sb.y, width: sb.width, height: sb.height }, false);
      }
      mainWindow.show();
      mainWindow.focus();
    }
  } finally {
    setTimeout(() => {
      isSyncingOverlayBounds = false;
    }, 120);
  }

  saveConfig();
  broadcastState();
  return getStateInfo();
}

function applyOverlayPatch(patch: Partial<OverlayConfig>): WindowStateInfo {
  config.overlay = {
    ...config.overlay,
    ...patch,
    width: clamp(patch.width ?? config.overlay.width, 160, 900),
    height: clamp(patch.height ?? config.overlay.height, 180, 1000),
    marginX: clamp(patch.marginX ?? config.overlay.marginX, 0, 400),
    marginY: clamp(patch.marginY ?? config.overlay.marginY, 0, 400),
    opacity: clamp(patch.opacity ?? config.overlay.opacity, 0.3, 1),
  };

  if (config.mode === 'overlay' && mainWindow && !mainWindow.isDestroyed()) {
    isSyncingOverlayBounds = true;
    try {
      const bounds = resolveOverlayBounds(config.overlay);
      mainWindow.setResizable(!config.overlay.positionLocked && !config.overlay.clickThrough);
      mainWindow.setBounds(bounds, false);
      mainWindow.setAlwaysOnTop(config.overlay.alwaysOnTop, 'screen-saver');
      mainWindow.setSkipTaskbar(config.overlay.skipTaskbarInOverlay);
      mainWindow.setOpacity(config.overlay.opacity);
      mainWindow.setIgnoreMouseEvents(config.overlay.clickThrough, { forward: false });
    } finally {
      setTimeout(() => {
        isSyncingOverlayBounds = false;
      }, 100);
    }
  }

  saveConfig();
  broadcastState();
  return getStateInfo();
}

function createTrayIcon() {
  const size = 32;
  const buf = Buffer.alloc(size * size * 4);
  const cx = 15.5;
  const cy = 15.5;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const dx = x - cx;
      const dy = y - cy;
      const d = Math.hypot(dx, dy);
      if (d <= 14) {
        // Gradient cyan/indigo circle with bright inner sparkle
        const t = (x + y) / (size * 2);
        let r = Math.round(99 + (56 - 99) * t);
        let g = Math.round(102 + (189 - 102) * t);
        let b = Math.round(241 + (248 - 241) * t);
        let a = d > 12.8 ? Math.round((14 - d) / 1.2 * 255) : 255;

        // Inner cute eyes/diamond highlight
        const inLeftEye = Math.hypot(x - 11.5, y - 15) <= 2.1;
        const inRightEye = Math.hypot(x - 19.5, y - 15) <= 2.1;
        const inRing = d > 11.2 && d <= 12.6;
        if (inLeftEye || inRightEye || inRing) {
          r = 255;
          g = 255;
          b = 255;
        }
        if (process.platform === 'win32') {
          buf[idx] = b;
          buf[idx + 1] = g;
          buf[idx + 2] = r;
          buf[idx + 3] = a;
        } else {
          buf[idx] = r;
          buf[idx + 1] = g;
          buf[idx + 2] = b;
          buf[idx + 3] = a;
        }
      }
    }
  }
  return nativeImage.createFromBitmap(buf, { width: size, height: size });
}

function rebuildTrayMenu(): void {
  if (!tray) return;
  const menu = Menu.buildFromTemplate([
    {
      label: config.mode === 'overlay' ? 'Mở bảng điều khiển (Ctrl+Shift+M)' : 'Thu về góc màn hình (Ctrl+Shift+M)',
      click: () => {
        applyWindowMode(config.mode === 'overlay' ? 'studio' : 'overlay');
      },
    },
    {
      label: 'Khóa xuyên chuột / Click-through (Ctrl+Shift+L)',
      type: 'checkbox',
      checked: config.overlay.clickThrough,
      click: (item) => {
        if (config.mode !== 'overlay' && item.checked) {
          config.overlay.clickThrough = true;
          applyWindowMode('overlay');
        } else {
          applyOverlayPatch({ clickThrough: item.checked });
        }
      },
    },
    {
      label: 'Luôn nổi trên cùng (Always on top)',
      type: 'checkbox',
      checked: config.overlay.alwaysOnTop,
      click: (item) => {
        applyOverlayPatch({ alwaysOnTop: item.checked });
      },
    },
    { type: 'separator' },
    {
      label: 'Biểu cảm nhanh (Expressions)',
      submenu: EXPRESSIONS.map((expr) => ({
        label: EXPRESSION_LABELS[expr],
        click: () => {
          mainWindow?.webContents.send('remote:expression', expr);
        },
      })),
    },
    {
      label: 'Hiệu chỉnh tư thế mặt (Calibrate)',
      click: () => {
        mainWindow?.webContents.send('remote:calibrate');
      },
    },
    { type: 'separator' },
    {
      label: 'Thoát LiveAvatar',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);
}

function setupTray(): void {
  tray = new Tray(createTrayIcon());
  tray.setToolTip('LiveAvatar Desktop');
  tray.on('click', () => {
    if (config.mode === 'overlay' && config.overlay.clickThrough) {
      applyOverlayPatch({ clickThrough: false });
    } else {
      applyWindowMode(config.mode === 'overlay' ? 'studio' : 'overlay');
    }
  });
  rebuildTrayMenu();
}

function registerHotkeys(): void {
  globalShortcut.unregisterAll();
  if (!config.globalHotkeysEnabled) return;

  globalShortcut.register('CommandOrControl+Shift+M', () => {
    applyWindowMode(config.mode === 'overlay' ? 'studio' : 'overlay');
  });

  globalShortcut.register('CommandOrControl+Shift+L', () => {
    if (config.mode !== 'overlay') {
      config.overlay.clickThrough = true;
      applyWindowMode('overlay');
    } else {
      applyOverlayPatch({ clickThrough: !config.overlay.clickThrough });
    }
  });

  globalShortcut.register('CommandOrControl+Shift+C', () => {
    mainWindow?.webContents.send('remote:calibrate');
  });

  EXPRESSIONS.forEach((expr, idx) => {
    globalShortcut.register(`CommandOrControl+Shift+${idx + 1}`, () => {
      mainWindow?.webContents.send('remote:expression', expr);
    });
  });
}

function sendSse(event: string, data: unknown): void {
  if (!sseClients.size) return;
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch {
      sseClients.delete(res);
    }
  }
}

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > 64 * 1024) {
        reject(new Error('Body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? (JSON.parse(text) as Record<string, unknown>) : {});
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function mimeType(filePath: string): string {
  if (filePath.endsWith('.html')) return 'text/html; charset=utf-8';
  if (filePath.endsWith('.js') || filePath.endsWith('.mjs')) return 'text/javascript; charset=utf-8';
  if (filePath.endsWith('.css')) return 'text/css; charset=utf-8';
  if (filePath.endsWith('.wasm')) return 'application/wasm';
  if (filePath.endsWith('.json')) return 'application/json; charset=utf-8';
  if (filePath.endsWith('.svg')) return 'image/svg+xml';
  if (filePath.endsWith('.png')) return 'image/png';
  return 'application/octet-stream';
}

async function handleHttpRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const reqUrl = new URL(req.url ?? '/', `http://127.0.0.1:${serverPort}`);
  const pathname = reqUrl.pathname;

  if (pathname === '/events' && req.method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'Access-Control-Allow-Origin': '*',
    });
    res.write(`event: view\ndata: ${JSON.stringify(latestObsView)}\n\n`);
    if (latestObsLighting) {
      res.write(`event: lighting\ndata: ${JSON.stringify(latestObsLighting)}\n\n`);
    }
    sseClients.add(res);
    req.on('close', () => sseClients.delete(res));
    return;
  }

  if (pathname === '/avatar.mavatar' && req.method === 'GET') {
    let bytes = currentAvatarBytes;
    if (!bytes) {
      const fallback = path.join(appRoot, 'yuki.mavatar');
      if (existsSync(fallback)) {
        bytes = await readFile(fallback);
      }
    }
    if (!bytes) {
      res.writeHead(404);
      res.end('No avatar loaded');
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
    });
    res.end(bytes);
    return;
  }

  if ((pathname === '/api/expression' || pathname === '/api/preset') && req.method === 'POST') {
    const token = req.headers['x-studio-token'];
    if (token !== remoteToken) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Unauthorized' }));
      return;
    }
    try {
      const body = await readJsonBody(req);
      if (pathname === '/api/expression' && typeof body.expression === 'string') {
        if ((EXPRESSIONS as readonly string[]).includes(body.expression)) {
          mainWindow?.webContents.send('remote:expression', body.expression);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
          return;
        }
      }
      if (pathname === '/api/preset' && typeof body.preset === 'number') {
        const slot = Math.trunc(body.preset);
        if (slot >= 1 && slot <= 8) {
          mainWindow?.webContents.send('remote:preset', slot);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
          return;
        }
      }
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid payload' }));
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Bad request' }));
    }
    return;
  }

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    try {
      const target = new URL(reqUrl.pathname + reqUrl.search, devUrl);
      const upstream = await fetch(target);
      const buf = Buffer.from(await upstream.arrayBuffer());
      const headers: Record<string, string> = {};
      upstream.headers.forEach((value, key) => {
        if (!['content-encoding', 'transfer-encoding', 'content-length'].includes(key.toLowerCase())) {
          headers[key] = value;
        }
      });
      res.writeHead(upstream.status, headers);
      res.end(buf);
    } catch {
      res.writeHead(502);
      res.end('Vite dev server unreachable');
    }
    return;
  }

  const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const resolved = path.resolve(distDir, rel);
  if (!resolved.startsWith(path.resolve(distDir))) {
    res.writeHead(403);
    res.end();
    return;
  }
  try {
    const data = await readFile(resolved);
    res.writeHead(200, {
      'Content-Type': mimeType(resolved),
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end('Not found');
  }
}

async function startLocalServer(): Promise<number> {
  const server = createServer((req, res) => {
    void handleHttpRequest(req, res);
  });
  return new Promise((resolve) => {
    server.once('error', () => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        resolve(typeof addr === 'object' && addr ? addr.port : DEFAULT_PORT);
      });
    });
    server.listen(DEFAULT_PORT, '127.0.0.1', () => {
      resolve(DEFAULT_PORT);
    });
  });
}

async function readMavatarFromDisk(filePath: string): Promise<LoadedAvatarFile | null> {
  try {
    if (!existsSync(filePath)) return null;
    const buf = await readFile(filePath);
    currentAvatarName = path.basename(filePath);
    currentAvatarBytes = buf;
    recordAvatarPath(filePath);
    sendSse('avatar-reloaded', { name: currentAvatarName, t: Date.now() });
    return {
      path: filePath,
      name: currentAvatarName,
      bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength),
    };
  } catch {
    return null;
  }
}

function createWindow(): void {
  const isOverlay = config.mode === 'overlay';
  const initialBounds = isOverlay
    ? resolveOverlayBounds(config.overlay)
    : {
        width: config.studioBounds.width,
        height: config.studioBounds.height,
        ...(typeof config.studioBounds.x === 'number' ? { x: config.studioBounds.x } : {}),
        ...(typeof config.studioBounds.y === 'number' ? { y: config.studioBounds.y } : {}),
      };

  mainWindow = new BrowserWindow({
    ...initialBounds,
    minWidth: isOverlay ? 140 : 960,
    minHeight: isOverlay ? 160 : 640,
    frame: false,
    transparent: true,
    hasShadow: false,
    backgroundColor: '#00000000',
    alwaysOnTop: isOverlay ? config.overlay.alwaysOnTop : false,
    skipTaskbar: isOverlay ? config.overlay.skipTaskbarInOverlay : false,
    resizable: isOverlay ? !config.overlay.positionLocked && !config.overlay.clickThrough : true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  if (isOverlay) {
    mainWindow.setAlwaysOnTop(config.overlay.alwaysOnTop, 'screen-saver');
    mainWindow.setOpacity(config.overlay.opacity);
    mainWindow.setIgnoreMouseEvents(config.overlay.clickThrough, { forward: false });
  }

  mainWindow.on('moved', () => {
    if (!mainWindow || isSyncingOverlayBounds) return;
    const b = mainWindow.getBounds();
    if (config.mode === 'overlay') {
      config.overlay.corner = 'custom';
      config.overlay.customX = b.x;
      config.overlay.customY = b.y;
      saveConfig();
      broadcastState();
    } else if (!mainWindow.isMaximized()) {
      config.studioBounds = b;
      saveConfig();
    }
  });

  mainWindow.on('resized', () => {
    if (!mainWindow || isSyncingOverlayBounds) return;
    const b = mainWindow.getBounds();
    if (config.mode === 'overlay') {
      config.overlay.width = b.width;
      config.overlay.height = b.height;
      saveConfig();
      broadcastState();
    } else if (!mainWindow.isMaximized()) {
      config.studioBounds = b;
      saveConfig();
    }
  });

  mainWindow.on('maximize', () => broadcastState());
  mainWindow.on('unmaximize', () => broadcastState());

  mainWindow.on('close', (e) => {
    if (!isQuitting && config.mode === 'overlay') {
      e.preventDefault();
      applyOverlayPatch({ clickThrough: false });
      applyWindowMode('studio');
    }
  });

  void mainWindow.loadURL(`http://127.0.0.1:${serverPort}/index.html`);
}

function registerIpc(): void {
  ipcMain.handle('app:get-state', () => getStateInfo());
  ipcMain.handle('app:set-mode', (_e, mode: WindowMode) => applyWindowMode(mode));
  ipcMain.handle('app:update-overlay', (_e, patch: Partial<OverlayConfig>) => applyOverlayPatch(patch));

  ipcMain.on('app:move-window-by', (_e, dx: number, dy: number) => {
    if (!mainWindow || mainWindow.isDestroyed() || config.mode !== 'overlay' || config.overlay.positionLocked) {
      return;
    }
    const [x, y] = mainWindow.getPosition();
    const nx = Math.round(x + dx);
    const ny = Math.round(y + dy);
    isSyncingOverlayBounds = true;
    mainWindow.setPosition(nx, ny, false);
    config.overlay.corner = 'custom';
    config.overlay.customX = nx;
    config.overlay.customY = ny;
    setTimeout(() => {
      isSyncingOverlayBounds = false;
    }, 30);
    saveConfig();
  });

  ipcMain.handle('app:set-window-pos', (_e, x: number, y: number) => {
    if (mainWindow && !mainWindow.isDestroyed() && config.mode === 'overlay') {
      isSyncingOverlayBounds = true;
      mainWindow.setPosition(Math.round(x), Math.round(y), false);
      config.overlay.corner = 'custom';
      config.overlay.customX = Math.round(x);
      config.overlay.customY = Math.round(y);
      setTimeout(() => {
        isSyncingOverlayBounds = false;
      }, 60);
      saveConfig();
      broadcastState();
    }
    return getStateInfo();
  });

  ipcMain.handle('app:set-global-hotkeys', (_e, enabled: boolean) => {
    config.globalHotkeysEnabled = Boolean(enabled);
    registerHotkeys();
    saveConfig();
    broadcastState();
    return getStateInfo();
  });

  ipcMain.handle('app:regenerate-token', () => {
    remoteToken = randomBytes(16).toString('hex');
    broadcastState();
    return getStateInfo();
  });

  ipcMain.on('win:minimize', () => mainWindow?.minimize());
  ipcMain.handle('win:maximize-toggle', () => {
    if (!mainWindow) return false;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
    broadcastState();
    return mainWindow.isMaximized();
  });
  ipcMain.on('win:close', () => {
    isQuitting = true;
    app.quit();
  });

  ipcMain.handle('avatar:open-dialog', async () => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Chọn file nhân vật .mavatar',
      properties: ['openFile'],
      filters: [{ name: 'Mesh Avatar Package', extensions: ['mavatar'] }],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    return readMavatarFromDisk(res.filePaths[0]);
  });

  ipcMain.handle('avatar:load-path', async (_e, filePath: string) => {
    return readMavatarFromDisk(filePath);
  });

  ipcMain.handle('avatar:get-initial', async () => {
    if (config.lastAvatarPath && existsSync(config.lastAvatarPath)) {
      const loaded = await readMavatarFromDisk(config.lastAvatarPath);
      if (loaded) return loaded;
    }
    const defaultYuki = path.join(appRoot, 'yuki.mavatar');
    if (existsSync(defaultYuki)) {
      return readMavatarFromDisk(defaultYuki);
    }
    return null;
  });

  ipcMain.handle('avatar:get-recent', () => {
    return config.recentAvatars.filter((p) => existsSync(p));
  });

  ipcMain.on('obs:set-avatar', (_e, name: string, bytes: Uint8Array) => {
    currentAvatarName = name || 'avatar.mavatar';
    currentAvatarBytes = Buffer.from(bytes);
    sendSse('avatar-reloaded', { name: currentAvatarName, t: Date.now() });
  });

  ipcMain.on('obs:pose', (_e, params: Record<string, number>, t: number) => {
    sendSse('pose', { params, t });
  });

  ipcMain.on('obs:lighting', (_e, lighting: unknown) => {
    latestObsLighting = lighting;
    sendSse('lighting', lighting);
  });

  ipcMain.on('obs:view', (_e, view: unknown) => {
    latestObsView = view;
    sendSse('view', view);
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (config.mode === 'overlay' && config.overlay.clickThrough) {
        applyOverlayPatch({ clickThrough: false });
      }
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

void app.whenReady().then(async () => {
  if (!gotLock) return;
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => {
    return permission === 'media' || permission === 'mediaKeySystem';
  });
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(permission === 'media' || permission === 'mediaKeySystem');
  });

  serverPort = await startLocalServer();
  registerIpc();
  setupTray();
  registerHotkeys();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
