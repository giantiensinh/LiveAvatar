export type CornerPreset = 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left' | 'custom';

export type WindowMode = 'studio' | 'overlay';

export interface OverlayConfig {
  corner: CornerPreset;
  width: number;
  height: number;
  marginX: number;
  marginY: number;
  customX: number | null;
  customY: number | null;
  alwaysOnTop: boolean;
  positionLocked: boolean;
  clickThrough: boolean;
  opacity: number;
  skipTaskbarInOverlay: boolean;
}

export interface StudioBounds {
  width: number;
  height: number;
  x?: number;
  y?: number;
}

export interface PersistedAppConfig {
  mode: WindowMode;
  studioBounds: StudioBounds;
  overlay: OverlayConfig;
  lastAvatarPath: string | null;
  recentAvatars: string[];
  globalHotkeysEnabled: boolean;
}

export interface WindowStateInfo {
  mode: WindowMode;
  overlay: OverlayConfig;
  globalHotkeysEnabled: boolean;
  obsBaseUrl: string;
  remoteToken: string;
  isMaximized: boolean;
}

export interface LoadedAvatarFile {
  path: string;
  name: string;
  bytes: Uint8Array;
}
