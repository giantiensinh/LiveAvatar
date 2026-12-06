import { contextBridge, ipcRenderer } from 'electron';
import type { LoadedAvatarFile, OverlayConfig, WindowMode, WindowStateInfo } from './types';

export interface DesktopAPI {
  getState(): Promise<WindowStateInfo>;
  setMode(mode: WindowMode): Promise<WindowStateInfo>;
  updateOverlay(patch: Partial<OverlayConfig>): Promise<WindowStateInfo>;
  moveWindowBy(dx: number, dy: number): void;
  setWindowPosition(x: number, y: number): Promise<WindowStateInfo>;
  setGlobalHotkeys(enabled: boolean): Promise<WindowStateInfo>;
  regenerateToken(): Promise<WindowStateInfo>;
  windowMinimize(): void;
  windowMaximizeToggle(): Promise<boolean>;
  windowClose(): void;
  openAvatarDialog(): Promise<LoadedAvatarFile | null>;
  loadAvatarPath(filePath: string): Promise<LoadedAvatarFile | null>;
  getInitialAvatar(): Promise<LoadedAvatarFile | null>;
  getRecentAvatars(): Promise<string[]>;
  setCurrentAvatarBytes(name: string, bytes: Uint8Array): void;
  publishObsPose(params: Record<string, number>, t: number): void;
  publishObsLighting(lighting: unknown): void;
  publishObsView(view: {
    background: string;
    fit: 'contain' | 'cover';
    scale: number;
    offsetX: number;
    offsetY: number;
    idle: boolean;
  }): void;
  onStateChange(cb: (state: WindowStateInfo) => void): () => void;
  onRemoteExpression(cb: (expression: string) => void): () => void;
  onRemotePreset(cb: (preset: number) => void): () => void;
  onCalibrateCommand(cb: () => void): () => void;
}

const api: DesktopAPI = {
  getState: () => ipcRenderer.invoke('app:get-state'),
  setMode: (mode) => ipcRenderer.invoke('app:set-mode', mode),
  updateOverlay: (patch) => ipcRenderer.invoke('app:update-overlay', patch),
  moveWindowBy: (dx, dy) => ipcRenderer.send('app:move-window-by', dx, dy),
  setWindowPosition: (x, y) => ipcRenderer.invoke('app:set-window-pos', x, y),
  setGlobalHotkeys: (enabled) => ipcRenderer.invoke('app:set-global-hotkeys', enabled),
  regenerateToken: () => ipcRenderer.invoke('app:regenerate-token'),
  windowMinimize: () => ipcRenderer.send('win:minimize'),
  windowMaximizeToggle: () => ipcRenderer.invoke('win:maximize-toggle'),
  windowClose: () => ipcRenderer.send('win:close'),
  openAvatarDialog: () => ipcRenderer.invoke('avatar:open-dialog'),
  loadAvatarPath: (filePath) => ipcRenderer.invoke('avatar:load-path', filePath),
  getInitialAvatar: () => ipcRenderer.invoke('avatar:get-initial'),
  getRecentAvatars: () => ipcRenderer.invoke('avatar:get-recent'),
  setCurrentAvatarBytes: (name, bytes) => ipcRenderer.send('obs:set-avatar', name, bytes),
  publishObsPose: (params, t) => ipcRenderer.send('obs:pose', params, t),
  publishObsLighting: (lighting) => ipcRenderer.send('obs:lighting', lighting),
  publishObsView: (view) => ipcRenderer.send('obs:view', view),
  onStateChange: (cb) => {
    const fn = (_: unknown, state: WindowStateInfo) => cb(state);
    ipcRenderer.on('app:state-changed', fn);
    return () => ipcRenderer.removeListener('app:state-changed', fn);
  },
  onRemoteExpression: (cb) => {
    const fn = (_: unknown, expression: string) => cb(expression);
    ipcRenderer.on('remote:expression', fn);
    return () => ipcRenderer.removeListener('remote:expression', fn);
  },
  onRemotePreset: (cb) => {
    const fn = (_: unknown, preset: number) => cb(preset);
    ipcRenderer.on('remote:preset', fn);
    return () => ipcRenderer.removeListener('remote:preset', fn);
  },
  onCalibrateCommand: (cb) => {
    const fn = () => cb();
    ipcRenderer.on('remote:calibrate', fn);
    return () => ipcRenderer.removeListener('remote:calibrate', fn);
  },
};

contextBridge.exposeInMainWorld('desktopAPI', api);
