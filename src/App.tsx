import { useEffect, useRef, useState, type DragEvent, type PointerEvent, type WheelEvent } from 'react';
import {
  Camera,
  CameraOff,
  Copy,
  Crosshair,
  ExternalLink,
  FolderOpen,
  Ghost,
  Lock,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Minus,
  Monitor,
  Move,
  Palette,
  Pin,
  PinOff,
  RotateCcw,
  Sliders,
  Sparkles,
  Square,
  Sun,
  Unlock,
  Video,
  X,
} from 'lucide-react';
import {
  DEFAULT_LIGHTING,
  LIVE_EXPRESSIONS,
  type LightingSettings,
  type LiveExpression,
  type MeshAvatar,
} from 'mesh-avatar';
import type { CornerPreset, LoadedAvatarFile, WindowStateInfo } from '../electron/types';
import { LightingControls, LightHandle } from './components/LightingControls';
import { text, type Lang } from './i18n';
import { createAvatarView } from './live/avatar-view';
import { CameraCapture, MicrophoneCapture, type CameraState, type MicState } from './live/media';
import { FacePose, type TrackingOptions } from './live/tracking';

type TabId = 'tracking' | 'overlay' | 'expression' | 'lighting' | 'obs';

interface LocalPrefs {
  lang: Lang;
  background: string;
  fit: 'contain' | 'cover';
  scale: number;
  offsetX: number;
  offsetY: number;
  autoIdle: boolean;
  talkGain: number;
  swayGain: number;
  micGain: number;
  tracking: TrackingOptions;
  lighting: LightingSettings;
  presets: (LightingSettings | null)[];
}

const PREFS_KEY = 'liveavatar.prefs.v1';

function loadPrefs(): LocalPrefs {
  const fallback: LocalPrefs = {
    lang: 'vi',
    background: 'transparent',
    fit: 'contain',
    scale: 1,
    offsetX: 0,
    offsetY: 0,
    autoIdle: true,
    talkGain: 1,
    swayGain: 1,
    micGain: 1.2,
    tracking: { mirror: true, sensitivity: 1, smoothing: 0.35 },
    lighting: { ...DEFAULT_LIGHTING },
    presets: Array.from({ length: 8 }, () => null),
  };
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<LocalPrefs>;
    return {
      ...fallback,
      ...parsed,
      tracking: { ...fallback.tracking, ...(parsed.tracking ?? {}) },
      lighting: { ...fallback.lighting, ...(parsed.lighting ?? {}) },
      presets: Array.isArray(parsed.presets)
        ? Array.from({ length: 8 }, (_, i) => parsed.presets?.[i] ?? null)
        : fallback.presets,
    };
  } catch {
    return fallback;
  }
}

export function App() {
  const [prefs, setPrefs] = useState<LocalPrefs>(() => loadPrefs());
  const t = text[prefs.lang];

  const [winState, setWinState] = useState<WindowStateInfo | null>(null);
  const [tab, setTab] = useState<TabId>('tracking');
  const [avatarFile, setAvatarFile] = useState<LoadedAvatarFile | null>(null);
  const [recentAvatars, setRecentAvatars] = useState<string[]>([]);
  const [avatarStatus, setAvatarStatus] = useState<'empty' | 'loading' | 'ready' | 'error'>('empty');
  const [motions, setMotions] = useState<{ id: string; label: string; idle: boolean }[]>([]);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  // Tracking & Media states
  const [cameraState, setCameraState] = useState<CameraState>('stopped');
  const [micState, setMicState] = useState<MicState>('micOff');
  const [isTrackingFace, setIsTrackingFace] = useState(false);
  const [calibrated, setCalibrated] = useState(false);
  const [showCameraPreview, setShowCameraPreview] = useState(true);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [cameraId, setCameraId] = useState('');
  const [micId, setMicId] = useState('');
  const [micVu, setMicVu] = useState(0);
  const [expression, setExpression] = useState<LiveExpression>('neutral');
  const [copiedWhich, setCopiedWhich] = useState<'obs' | 'token' | 'exprUrl' | null>(null);

  const [avatarCanvas, setAvatarCanvas] = useState<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const cameraRef = useRef<CameraCapture | null>(null);
  const micRef = useRef<MicrophoneCapture | null>(null);
  const avatarRef = useRef<MeshAvatar | null>(null);
  const poseRef = useRef(new FacePose());
  const dragOverlayRef = useRef<{ active: boolean; lastX: number; lastY: number }>({
    active: false,
    lastX: 0,
    lastY: 0,
  });

  const liveRefs = useRef({
    prefs,
    cameraState,
    micState,
    expression,
  });
  liveRefs.current = { prefs, cameraState, micState, expression };

  // Persist user preferences
  useEffect(() => {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch {
      // ignore storage quota errors
    }
  }, [prefs]);

  // Sync window state & IPC listeners
  useEffect(() => {
    void window.desktopAPI.getState().then(setWinState);
    void window.desktopAPI.getRecentAvatars().then(setRecentAvatars);
    void window.desktopAPI.getInitialAvatar().then((initial) => {
      if (initial) setAvatarFile(initial);
    });

    const offState = window.desktopAPI.onStateChange(setWinState);
    const offExpr = window.desktopAPI.onRemoteExpression((expr) => {
      if ((LIVE_EXPRESSIONS as readonly string[]).includes(expr)) {
        setExpression(expr as LiveExpression);
      }
    });
    const offPreset = window.desktopAPI.onRemotePreset((slot) => {
      const preset = liveRefs.current.prefs.presets[slot - 1];
      if (preset) {
        setPrefs((cur) => ({ ...cur, lighting: { ...preset } }));
      }
    });
    const offCalibrate = window.desktopAPI.onCalibrateCommand(() => {
      setCalibrated(poseRef.current.calibrate(performance.now()));
    });

    return () => {
      offState();
      offExpr();
      offPreset();
      offCalibrate();
    };
  }, []);

  // Media devices setup
  const refreshDevices = () => {
    void navigator.mediaDevices?.enumerateDevices().then(setDevices).catch(() => undefined);
  };

  useEffect(() => {
    const capture = new CameraCapture(
      videoRef.current!,
      (result, now) => poseRef.current.update(result, now),
      (state) => {
        setCameraState(state);
        if (state !== 'running') setIsTrackingFace(false);
      }
    );
    const mic = new MicrophoneCapture(setMicState);
    cameraRef.current = capture;
    micRef.current = mic;
    refreshDevices();
    navigator.mediaDevices?.addEventListener('devicechange', refreshDevices);

    return () => {
      capture.stop();
      mic.stop();
      poseRef.current.reset();
      navigator.mediaDevices?.removeEventListener('devicechange', refreshDevices);
    };
  }, []);

  // Load & drive WebGL MeshAvatar whenever avatarFile or fit changes
  useEffect(() => {
    if (!avatarFile || !avatarCanvas) {
      setAvatarStatus('empty');
      return;
    }

    let cancelled = false;
    let view: Awaited<ReturnType<typeof createAvatarView>> | undefined;
    let lastObsPush = 0;
    let lastVuUi = 0;

    const clock = new Worker(new URL('./live/clock-worker.ts', import.meta.url), { type: 'module' });
    clock.onmessage = () => {
      view?.updateIfStalled(performance.now());
    };

    setAvatarStatus('loading');
    const blob = new Blob([new Uint8Array(avatarFile.bytes)], { type: 'application/octet-stream' });

    void createAvatarView(
      avatarCanvas,
      {
        source: blob,
        fit: prefs.fit,
        idle: prefs.autoIdle,
        lighting: prefs.lighting,
      },
      (avatar, now, dt) => {
        const { prefs: curPrefs, micState: curMic } = liveRefs.current;
        const sampled = poseRef.current.sample(now, dt, curPrefs.tracking);
        setIsTrackingFace((prev) => (prev === sampled.tracking ? prev : sampled.tracking));
        avatar.setAutoIdle(curPrefs.autoIdle && !sampled.tracking);
        avatar.setAutoMotion(curPrefs.autoIdle && !sampled.tracking);
        avatar.setParameters(sampled.params, sampled.weight);

        const micOn = curMic === 'micOn';
        const level = micOn ? micRef.current?.level(curPrefs.micGain) ?? 0 : 0;
        avatar.setSpeaking(micOn);
        avatar.setVoiceLevel(level);
        if (now - lastVuUi > 60) {
          lastVuUi = now;
          setMicVu(level);
        }
      },
      (avatar, now) => {
        const { cameraState: curCam, micState: curMic } = liveRefs.current;
        if (
          now - lastObsPush >= 1000 / 60 &&
          (curCam === 'running' || curMic === 'micOn' || avatar.getExpression().active)
        ) {
          lastObsPush = now;
          window.desktopAPI.publishObsPose(avatar.getParameters(), now);
        }
      }
    )
      .then((loadedView) => {
        if (cancelled) {
          loadedView.destroy();
          return;
        }
        view = loadedView;
        avatarRef.current = loadedView.avatar;
        loadedView.avatar.setLighting(liveRefs.current.prefs.lighting);
        loadedView.avatar.setExpression(liveRefs.current.expression);
        loadedView.avatar.setTalkGain(liveRefs.current.prefs.talkGain);
        loadedView.avatar.setSwayGain(liveRefs.current.prefs.swayGain);
        setMotions(loadedView.avatar.motions ?? []);
        setAvatarStatus('ready');
      })
      .catch(() => {
        if (!cancelled) setAvatarStatus('error');
      });

    return () => {
      cancelled = true;
      clock.terminate();
      view?.destroy();
      avatarRef.current = null;
      setMotions([]);
    };
  }, [avatarCanvas, avatarFile, prefs.fit]);

  // Sync dynamic avatar settings & publish to OBS
  useEffect(() => {
    avatarRef.current?.setLighting(prefs.lighting);
    window.desktopAPI.publishObsLighting(prefs.lighting);
  }, [prefs.lighting]);

  useEffect(() => {
    avatarRef.current?.setExpression(expression);
  }, [expression]);

  useEffect(() => {
    avatarRef.current?.setTalkGain(prefs.talkGain);
  }, [prefs.talkGain]);

  useEffect(() => {
    avatarRef.current?.setSwayGain(prefs.swayGain);
  }, [prefs.swayGain]);

  useEffect(() => {
    window.desktopAPI.publishObsView({
      background: prefs.background,
      fit: prefs.fit,
      scale: prefs.scale,
      offsetX: prefs.offsetX,
      offsetY: prefs.offsetY,
      idle: prefs.autoIdle,
    });
  }, [prefs.background, prefs.fit, prefs.scale, prefs.offsetX, prefs.offsetY, prefs.autoIdle]);

  // Focused keyboard shortcuts (1-8 expressions, Shift+1-8 lighting presets)
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        event.repeat ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        target?.closest('input, select, textarea, [contenteditable="true"]')
      ) {
        return;
      }
      if (event.shiftKey) {
        const m = /^Digit([1-8])$/.exec(event.code);
        if (m) {
          event.preventDefault();
          const preset = liveRefs.current.prefs.presets[Number(m[1]) - 1];
          if (preset) setPrefs((cur) => ({ ...cur, lighting: { ...preset } }));
        }
        return;
      }
      if (/^[1-8]$/.test(event.key)) {
        const name = LIVE_EXPRESSIONS[Number(event.key) - 1];
        if (name) {
          event.preventDefault();
          setExpression(name);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const openAvatarFile = async () => {
    const loaded = await window.desktopAPI.openAvatarDialog();
    if (loaded) {
      setAvatarFile(loaded);
      void window.desktopAPI.getRecentAvatars().then(setRecentAvatars);
    }
  };

  const loadRecentAvatar = async (filePath: string) => {
    const loaded = await window.desktopAPI.loadAvatarPath(filePath);
    if (loaded) {
      setAvatarFile(loaded);
      void window.desktopAPI.getRecentAvatars().then(setRecentAvatars);
    }
  };

  const handleFileDrop = async (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingFile(false);
    const file = e.dataTransfer.files?.[0];
    if (!file || !file.name.toLowerCase().endsWith('.mavatar')) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    window.desktopAPI.setCurrentAvatarBytes(file.name, bytes);
    setAvatarFile({ path: file.name, name: file.name, bytes });
  };

  const copyText = (which: 'obs' | 'token' | 'exprUrl', val: string) => {
    void navigator.clipboard.writeText(val).then(() => {
      setCopiedWhich(which);
      setTimeout(() => setCopiedWhich(null), 1500);
    });
  };

  const isOverlay = winState?.mode === 'overlay';
  const overlay = winState?.overlay;
  const cameraActive = cameraState === 'starting' || cameraState === 'running';
  const micActive = micState === 'micStarting' || micState === 'micOn';
  const trackingStatusText =
    cameraState === 'running' ? (isTrackingFace ? t.tracking : t.lost) : t[cameraState];

  // Overlay drag & wheel handlers
  const onOverlayPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!isOverlay || overlay?.positionLocked || overlay?.clickThrough || e.button !== 0) return;
    if ((e.target as HTMLElement).closest('.overlay-hud')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragOverlayRef.current = { active: true, lastX: e.screenX, lastY: e.screenY };
  };

  const onOverlayPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragOverlayRef.current.active) return;
    const dx = e.screenX - dragOverlayRef.current.lastX;
    const dy = e.screenY - dragOverlayRef.current.lastY;
    dragOverlayRef.current.lastX = e.screenX;
    dragOverlayRef.current.lastY = e.screenY;
    if (dx !== 0 || dy !== 0) {
      window.desktopAPI.moveWindowBy(dx, dy);
    }
  };

  const onOverlayPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragOverlayRef.current.active) return;
    dragOverlayRef.current.active = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const onOverlayWheel = (e: WheelEvent<HTMLDivElement>) => {
    if (!isOverlay || overlay?.positionLocked || overlay?.clickThrough) return;
    const delta = e.deltaY < 0 ? 0.08 : -0.08;
    setPrefs((cur) => ({
      ...cur,
      scale: Math.max(0.5, Math.min(2.5, Number((cur.scale + delta).toFixed(2)))),
    }));
  };

  const cycleCorner = () => {
    const order: CornerPreset[] = ['bottom-right', 'bottom-left', 'top-left', 'top-right'];
    const idx = order.indexOf(overlay?.corner ?? 'bottom-right');
    const next = order[(idx + 1) % order.length];
    void window.desktopAPI.updateOverlay({ corner: next });
  };

  const obsUrl = winState ? `${winState.obsBaseUrl}/stream.html` : 'http://127.0.0.1:17845/stream.html';

  // ==================== OVERLAY MODE RENDER ====================
  if (isOverlay) {
    return (
      <div
        className={`overlay-shell ${overlay?.positionLocked ? 'locked' : 'unlocked'}`}
        onPointerDown={onOverlayPointerDown}
        onPointerMove={onOverlayPointerMove}
        onPointerUp={onOverlayPointerUp}
        onWheel={onOverlayWheel}
        title={overlay?.positionLocked ? t.lockedBadge : `${t.hudDrag} • ${t.hudWheelHint}`}
      >
        <div className="overlay-canvas-wrap">
          <canvas
            ref={setAvatarCanvas}
            className="avatar-canvas"
            style={{
              transform: `translate(${prefs.offsetX}px, ${prefs.offsetY}px) scale(${prefs.scale})`,
            }}
          />
          <video ref={videoRef} autoPlay muted playsInline className="hidden-video" />
        </div>

        {/* Subtle hover mini HUD */}
        <div className="overlay-hud">
          {!overlay?.positionLocked && (
            <span className="hud-pill hud-drag-badge" title={t.hudDrag}>
              <Move size={13} />
            </span>
          )}
          <button type="button" className="hud-btn" onClick={cycleCorner} title={t.hudCorner}>
            <Monitor size={14} />
          </button>
          <button
            type="button"
            className={`hud-btn ${overlay?.positionLocked ? 'active' : ''}`}
            onClick={() => void window.desktopAPI.updateOverlay({ positionLocked: !overlay?.positionLocked })}
            title={overlay?.positionLocked ? t.hudUnlockPos : t.hudLockPos}
          >
            {overlay?.positionLocked ? <Lock size={14} /> : <Unlock size={14} />}
          </button>
          <button
            type="button"
            className="hud-btn"
            onClick={() => void window.desktopAPI.updateOverlay({ clickThrough: true })}
            title={t.hudClickThrough}
          >
            <Ghost size={14} />
          </button>
          <button
            type="button"
            className="hud-btn hud-btn-primary"
            onClick={() => void window.desktopAPI.setMode('studio')}
            title={t.hudExpand}
          >
            <Maximize2 size={14} />
          </button>
        </div>
      </div>
    );
  }

  // ==================== FULL STUDIO MODE RENDER ====================
  return (
    <div
      className="studio-shell"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingFile(true);
      }}
      onDragLeave={() => setIsDraggingFile(false)}
      onDrop={(e) => void handleFileDrop(e)}
    >
      {/* Custom Titlebar */}
      <header className="titlebar">
        <div className="titlebar-left">
          <div className="brand-dot">
            <Sparkles size={15} />
          </div>
          <span className="brand-title">{t.appName}</span>
          <span className="avatar-pill">
            {avatarFile ? avatarFile.name : t.noAvatar}
          </span>
          <span className={`status-badge ${isTrackingFace ? 'live' : cameraActive ? 'warn' : ''}`}>
            <span className="dot" />
            {trackingStatusText}
          </span>
        </div>

        <div className="titlebar-actions">
          <button type="button" className="tb-btn" onClick={() => void openAvatarFile()}>
            <FolderOpen size={14} />
            <span>{t.openMavatar}</span>
          </button>

          <button
            type="button"
            className="tb-btn tb-btn-accent"
            onClick={() => void window.desktopAPI.setMode('overlay')}
            title="Ctrl+Shift+M"
          >
            <Minimize2 size={14} />
            <span>{t.toOverlay}</span>
          </button>

          <button
            type="button"
            className="tb-btn tb-lang"
            onClick={() => setPrefs((cur) => ({ ...cur, lang: cur.lang === 'vi' ? 'en' : 'vi' }))}
          >
            {prefs.lang === 'vi' ? 'VI' : 'EN'}
          </button>

          <div className="win-controls">
            <button type="button" className="win-btn" onClick={() => window.desktopAPI.windowMinimize()}>
              <Minus size={14} />
            </button>
            <button
              type="button"
              className="win-btn"
              onClick={() => void window.desktopAPI.windowMaximizeToggle()}
            >
              <Square size={12} />
            </button>
            <button
              type="button"
              className="win-btn win-btn-close"
              onClick={() => window.desktopAPI.windowClose()}
            >
              <X size={14} />
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <div className="studio-body">
        {/* Stage / Viewport */}
        <section className="stage-panel">
          <div
            className={`stage-viewport ${prefs.background === 'transparent' ? 'checkerboard' : ''}`}
            style={prefs.background !== 'transparent' ? { backgroundColor: prefs.background } : undefined}
          >
            {avatarStatus === 'empty' && (
              <div className="empty-stage">
                <Sparkles size={42} />
                <h3>{t.noAvatar}</h3>
                <p>{t.dropHint}</p>
                <button type="button" className="btn btn-primary" onClick={() => void openAvatarFile()}>
                  <FolderOpen size={16} />
                  {t.openMavatar}
                </button>
              </div>
            )}

            <canvas
              ref={setAvatarCanvas}
              className="avatar-canvas"
              style={{
                transform: `translate(${prefs.offsetX}px, ${prefs.offsetY}px) scale(${prefs.scale})`,
              }}
            />

            {tab === 'lighting' && (
              <LightHandle
                value={prefs.lighting}
                onChange={(lighting) => setPrefs((cur) => ({ ...cur, lighting }))}
                hint={t.lightHandleHint}
              />
            )}

            {isDraggingFile && (
              <div className="drop-overlay">
                <FolderOpen size={44} />
                <span>{t.dropHint}</span>
              </div>
            )}
          </div>

          {/* Stage Bottom Quick Dock */}
          <div className="stage-dock">
            <div className="dock-expressions">
              {LIVE_EXPRESSIONS.map((name, i) => (
                <button
                  key={name}
                  type="button"
                  className={`expr-chip ${expression === name ? 'active' : ''}`}
                  onClick={() => setExpression(name)}
                >
                  <kbd>{i + 1}</kbd>
                  <span>{t[name]}</span>
                </button>
              ))}
            </div>
            <div className="dock-right">
              <div className="vu-mini" title={t.microphone}>
                {micActive ? <Mic size={14} /> : <MicOff size={14} />}
                <div className="vu-track">
                  <div className="vu-fill" style={{ width: `${Math.round(micVu * 100)}%` }} />
                </div>
              </div>
              <button
                type="button"
                className="btn btn-small"
                disabled={!isTrackingFace}
                onClick={() => setCalibrated(poseRef.current.calibrate(performance.now()))}
              >
                <Crosshair size={14} />
                <span>{t.calibrate}</span>
              </button>
            </div>
          </div>
        </section>

        {/* Right Control Sidebar */}
        <aside className="sidebar">
          <nav className="tabs">
            <button
              type="button"
              className={`tab-btn ${tab === 'tracking' ? 'active' : ''}`}
              onClick={() => setTab('tracking')}
            >
              <Camera size={15} />
              <span>{t.tabTracking}</span>
            </button>
            <button
              type="button"
              className={`tab-btn ${tab === 'overlay' ? 'active' : ''}`}
              onClick={() => setTab('overlay')}
            >
              <Pin size={15} />
              <span>{t.tabOverlay}</span>
            </button>
            <button
              type="button"
              className={`tab-btn ${tab === 'expression' ? 'active' : ''}`}
              onClick={() => setTab('expression')}
            >
              <Sparkles size={15} />
              <span>{t.tabExpression}</span>
            </button>
            <button
              type="button"
              className={`tab-btn ${tab === 'lighting' ? 'active' : ''}`}
              onClick={() => setTab('lighting')}
            >
              <Sun size={15} />
              <span>{t.tabLighting}</span>
            </button>
            <button
              type="button"
              className={`tab-btn ${tab === 'obs' ? 'active' : ''}`}
              onClick={() => setTab('obs')}
            >
              <Video size={15} />
              <span>{t.tabObs}</span>
            </button>
          </nav>

          <div className="sidebar-scroll">
            {/* TAB 1: CAMERA & MIC */}
            <div className={tab === 'tracking' ? 'panel-stack' : 'hidden-panel'}>
              <div className="card">
                <div className="card-title">
                  <Camera size={16} />
                  <span>{t.camera}</span>
                </div>

                <label className="field-col">
                  <span>{t.device}</span>
                  <select
                    value={cameraId}
                    disabled={cameraActive}
                    onChange={(e) => setCameraId(e.target.value)}
                  >
                    <option value="">{t.defaultDevice}</option>
                    {devices
                      .filter((d) => d.kind === 'videoinput' && d.deviceId)
                      .map((d, i) => (
                        <option key={d.deviceId} value={d.deviceId}>
                          {d.label || `Camera ${i + 1}`}
                        </option>
                      ))}
                  </select>
                </label>

                <div className="btn-row">
                  <button
                    type="button"
                    className={`btn ${cameraActive ? 'btn-danger' : 'btn-primary'}`}
                    disabled={!cameraActive && avatarStatus !== 'ready'}
                    onClick={() => {
                      setCalibrated(false);
                      poseRef.current.reset();
                      if (cameraActive) cameraRef.current?.stop();
                      else void cameraRef.current?.start(cameraId).then(refreshDevices);
                    }}
                  >
                    {cameraActive ? <CameraOff size={15} /> : <Camera size={15} />}
                    <span>{cameraActive ? t.stopCam : t.startCam}</span>
                  </button>

                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={!isTrackingFace}
                    onClick={() => setCalibrated(poseRef.current.calibrate(performance.now()))}
                  >
                    <Crosshair size={15} />
                    <span>{t.calibrate}</span>
                  </button>
                </div>

                <p className="hint">{calibrated ? t.calibrated : t.calibrateHint}</p>

                <label className="toggle-row">
                  <input
                    type="checkbox"
                    checked={prefs.tracking.mirror}
                    onChange={(e) =>
                      setPrefs((cur) => ({
                        ...cur,
                        tracking: { ...cur.tracking, mirror: e.target.checked },
                      }))
                    }
                  />
                  <span>{t.mirror}</span>
                </label>

                <label className="slider-row">
                  <div className="slider-head">
                    <span>{t.sensitivity}</span>
                    <span className="mono">{prefs.tracking.sensitivity.toFixed(2)}</span>
                  </div>
                  <input
                    type="range"
                    min="0.25"
                    max="2"
                    step="0.05"
                    value={prefs.tracking.sensitivity}
                    onChange={(e) =>
                      setPrefs((cur) => ({
                        ...cur,
                        tracking: { ...cur.tracking, sensitivity: Number(e.target.value) },
                      }))
                    }
                  />
                </label>

                <label className="slider-row">
                  <div className="slider-head">
                    <span>{t.smoothing}</span>
                    <span className="mono">{prefs.tracking.smoothing.toFixed(2)}</span>
                  </div>
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    value={prefs.tracking.smoothing}
                    onChange={(e) =>
                      setPrefs((cur) => ({
                        ...cur,
                        tracking: { ...cur.tracking, smoothing: Number(e.target.value) },
                      }))
                    }
                  />
                </label>

                <label className="toggle-row">
                  <input
                    type="checkbox"
                    checked={showCameraPreview}
                    onChange={(e) => setShowCameraPreview(e.target.checked)}
                  />
                  <span>{t.cameraPreview}</span>
                </label>

                <video
                  ref={videoRef}
                  autoPlay
                  muted
                  playsInline
                  className={showCameraPreview ? 'camera-preview' : 'hidden-video'}
                  style={{ transform: prefs.tracking.mirror ? 'scaleX(-1)' : undefined }}
                />
              </div>

              <div className="card">
                <div className="card-title">
                  <Mic size={16} />
                  <span>{t.microphone}</span>
                </div>

                <label className="toggle-row">
                  <input
                    type="checkbox"
                    checked={micActive}
                    disabled={!micActive && avatarStatus !== 'ready'}
                    onChange={(e) => {
                      if (e.target.checked) void micRef.current?.start(micId).then(refreshDevices);
                      else micRef.current?.stop();
                    }}
                  />
                  <span>{t[micState]}</span>
                </label>

                <select
                  value={micId}
                  disabled={micActive}
                  onChange={(e) => setMicId(e.target.value)}
                >
                  <option value="">{t.defaultDevice}</option>
                  {devices
                    .filter((d) => d.kind === 'audioinput' && d.deviceId)
                    .map((d, i) => (
                      <option key={d.deviceId} value={d.deviceId}>
                        {d.label || `Mic ${i + 1}`}
                      </option>
                    ))}
                </select>

                <div className="vu-bar">
                  <div className="vu-fill" style={{ width: `${Math.round(micVu * 100)}%` }} />
                </div>

                <label className="slider-row">
                  <div className="slider-head">
                    <span>{t.micGain}</span>
                    <span className="mono">{prefs.micGain.toFixed(2)}</span>
                  </div>
                  <input
                    type="range"
                    min="0.25"
                    max="5"
                    step="0.05"
                    value={prefs.micGain}
                    onChange={(e) => setPrefs((cur) => ({ ...cur, micGain: Number(e.target.value) }))}
                  />
                </label>

                <label className="slider-row">
                  <div className="slider-head">
                    <span>{t.talkGain}</span>
                    <span className="mono">{prefs.talkGain.toFixed(2)}</span>
                  </div>
                  <input
                    type="range"
                    min="0.2"
                    max="2"
                    step="0.05"
                    value={prefs.talkGain}
                    onChange={(e) => setPrefs((cur) => ({ ...cur, talkGain: Number(e.target.value) }))}
                  />
                </label>

                <label className="slider-row">
                  <div className="slider-head">
                    <span>{t.swayGain}</span>
                    <span className="mono">{prefs.swayGain.toFixed(2)}</span>
                  </div>
                  <input
                    type="range"
                    min="0"
                    max="2"
                    step="0.05"
                    value={prefs.swayGain}
                    onChange={(e) => setPrefs((cur) => ({ ...cur, swayGain: Number(e.target.value) }))}
                  />
                </label>
              </div>
            </div>

            {/* TAB 2: CORNER OVERLAY & FRAMING */}
            {tab === 'overlay' && overlay && (
              <div className="panel-stack">
                <div className="card">
                  <div className="card-title">
                    <Pin size={16} />
                    <span>{t.overlayTitle}</span>
                  </div>
                  <p className="hint">{t.overlayDesc}</p>

                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void window.desktopAPI.setMode('overlay')}
                  >
                    <Minimize2 size={15} />
                    <span>{t.toOverlay} (Ctrl+Shift+M)</span>
                  </button>

                  <div className="section-label">{t.cornerPreset}</div>
                  <div className="corner-grid">
                    {(
                      [
                        ['top-left', t.topLeft],
                        ['top-right', t.topRight],
                        ['bottom-left', t.bottomLeft],
                        ['bottom-right', t.bottomRight],
                      ] as const
                    ).map(([corner, label]) => (
                      <button
                        key={corner}
                        type="button"
                        className={`chip-btn ${overlay.corner === corner ? 'active' : ''}`}
                        onClick={() => void window.desktopAPI.updateOverlay({ corner })}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  <div className="section-label">{t.sizePreset}</div>
                  <div className="btn-row">
                    <button
                      type="button"
                      className="chip-btn"
                      onClick={() => void window.desktopAPI.updateOverlay({ width: 220, height: 260 })}
                    >
                      {t.sizeSmall} (220×260)
                    </button>
                    <button
                      type="button"
                      className="chip-btn"
                      onClick={() => void window.desktopAPI.updateOverlay({ width: 300, height: 360 })}
                    >
                      {t.sizeMedium} (300×360)
                    </button>
                    <button
                      type="button"
                      className="chip-btn"
                      onClick={() => void window.desktopAPI.updateOverlay({ width: 380, height: 460 })}
                    >
                      {t.sizeLarge} (380×460)
                    </button>
                  </div>

                  <label className="slider-row">
                    <div className="slider-head">
                      <span>{t.overlayWidth}</span>
                      <span className="mono">{overlay.width}px</span>
                    </div>
                    <input
                      type="range"
                      min="160"
                      max="700"
                      step="10"
                      value={overlay.width}
                      onChange={(e) =>
                        void window.desktopAPI.updateOverlay({ width: Number(e.target.value) })
                      }
                    />
                  </label>

                  <label className="slider-row">
                    <div className="slider-head">
                      <span>{t.overlayHeight}</span>
                      <span className="mono">{overlay.height}px</span>
                    </div>
                    <input
                      type="range"
                      min="180"
                      max="800"
                      step="10"
                      value={overlay.height}
                      onChange={(e) =>
                        void window.desktopAPI.updateOverlay({ height: Number(e.target.value) })
                      }
                    />
                  </label>

                  <div className="two-col">
                    <label className="slider-row">
                      <div className="slider-head">
                        <span>{t.marginX}</span>
                        <span className="mono">{overlay.marginX}px</span>
                      </div>
                      <input
                        type="range"
                        min="0"
                        max="150"
                        step="2"
                        value={overlay.marginX}
                        onChange={(e) =>
                          void window.desktopAPI.updateOverlay({ marginX: Number(e.target.value) })
                        }
                      />
                    </label>
                    <label className="slider-row">
                      <div className="slider-head">
                        <span>{t.marginY}</span>
                        <span className="mono">{overlay.marginY}px</span>
                      </div>
                      <input
                        type="range"
                        min="0"
                        max="150"
                        step="2"
                        value={overlay.marginY}
                        onChange={(e) =>
                          void window.desktopAPI.updateOverlay({ marginY: Number(e.target.value) })
                        }
                      />
                    </label>
                  </div>

                  <label className="slider-row">
                    <div className="slider-head">
                      <span>{t.opacity}</span>
                      <span className="mono">{Math.round(overlay.opacity * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min="0.3"
                      max="1"
                      step="0.05"
                      value={overlay.opacity}
                      onChange={(e) =>
                        void window.desktopAPI.updateOverlay({ opacity: Number(e.target.value) })
                      }
                    />
                  </label>

                  <label className="toggle-row">
                    <input
                      type="checkbox"
                      checked={overlay.alwaysOnTop}
                      onChange={(e) =>
                        void window.desktopAPI.updateOverlay({ alwaysOnTop: e.target.checked })
                      }
                    />
                    <span>{t.alwaysOnTop}</span>
                  </label>

                  <label className="toggle-row">
                    <input
                      type="checkbox"
                      checked={overlay.positionLocked}
                      onChange={(e) =>
                        void window.desktopAPI.updateOverlay({ positionLocked: e.target.checked })
                      }
                    />
                    <span>{t.positionLocked}</span>
                  </label>

                  <label className="toggle-row">
                    <input
                      type="checkbox"
                      checked={overlay.clickThrough}
                      onChange={(e) =>
                        void window.desktopAPI.updateOverlay({ clickThrough: e.target.checked })
                      }
                    />
                    <span>{t.clickThrough}</span>
                  </label>
                  <p className="hint">{t.clickThroughHint}</p>

                  <label className="toggle-row">
                    <input
                      type="checkbox"
                      checked={overlay.skipTaskbarInOverlay}
                      onChange={(e) =>
                        void window.desktopAPI.updateOverlay({ skipTaskbarInOverlay: e.target.checked })
                      }
                    />
                    <span>{t.skipTaskbar}</span>
                  </label>
                </div>

                <div className="card">
                  <div className="card-title">
                    <Palette size={16} />
                    <span>{t.framingTitle}</span>
                  </div>

                  <label className="field-col">
                    <span>{t.fit}</span>
                    <select
                      value={prefs.fit}
                      onChange={(e) =>
                        setPrefs((cur) => ({ ...cur, fit: e.target.value as 'contain' | 'cover' }))
                      }
                    >
                      <option value="contain">{t.contain}</option>
                      <option value="cover">{t.cover}</option>
                    </select>
                  </label>

                  <label className="slider-row">
                    <div className="slider-head">
                      <span>{t.avatarScale}</span>
                      <span className="mono">{prefs.scale.toFixed(2)}x</span>
                    </div>
                    <input
                      type="range"
                      min="0.5"
                      max="2.5"
                      step="0.05"
                      value={prefs.scale}
                      onChange={(e) => setPrefs((cur) => ({ ...cur, scale: Number(e.target.value) }))}
                    />
                  </label>

                  <div className="two-col">
                    <label className="slider-row">
                      <div className="slider-head">
                        <span>{t.offsetX}</span>
                        <span className="mono">{prefs.offsetX}px</span>
                      </div>
                      <input
                        type="range"
                        min="-200"
                        max="200"
                        step="5"
                        value={prefs.offsetX}
                        onChange={(e) =>
                          setPrefs((cur) => ({ ...cur, offsetX: Number(e.target.value) }))
                        }
                      />
                    </label>
                    <label className="slider-row">
                      <div className="slider-head">
                        <span>{t.offsetY}</span>
                        <span className="mono">{prefs.offsetY}px</span>
                      </div>
                      <input
                        type="range"
                        min="-200"
                        max="200"
                        step="5"
                        value={prefs.offsetY}
                        onChange={(e) =>
                          setPrefs((cur) => ({ ...cur, offsetY: Number(e.target.value) }))
                        }
                      />
                    </label>
                  </div>

                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() =>
                      setPrefs((cur) => ({ ...cur, scale: 1, offsetX: 0, offsetY: 0 }))
                    }
                  >
                    <RotateCcw size={14} />
                    <span>{t.resetTransform}</span>
                  </button>

                  <label className="field-col">
                    <span>{t.background}</span>
                    <select
                      value={
                        ['transparent', '#00ff00', '#0000ff'].includes(prefs.background)
                          ? prefs.background
                          : 'custom'
                      }
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val !== 'custom') setPrefs((cur) => ({ ...cur, background: val }));
                        else if (prefs.background === 'transparent')
                          setPrefs((cur) => ({ ...cur, background: '#18181b' }));
                      }}
                    >
                      <option value="transparent">{t.transparent}</option>
                      <option value="#00ff00">{t.green}</option>
                      <option value="#0000ff">{t.blue}</option>
                      <option value="custom">{t.customColor}</option>
                    </select>
                  </label>

                  <label className="color-field">
                    <span>{t.customColor}</span>
                    <input
                      type="color"
                      value={prefs.background === 'transparent' ? '#18181b' : prefs.background}
                      onChange={(e) => setPrefs((cur) => ({ ...cur, background: e.target.value }))}
                    />
                  </label>
                </div>
              </div>
            )}

            {/* TAB 3: EXPRESSIONS & MOTIONS */}
            {tab === 'expression' && (
              <div className="panel-stack">
                <div className="card">
                  <div className="card-title">
                    <Sparkles size={16} />
                    <span>{t.expression}</span>
                  </div>
                  <div className="expr-grid">
                    {LIVE_EXPRESSIONS.map((name, i) => (
                      <button
                        key={name}
                        type="button"
                        className={`chip-btn ${expression === name ? 'active' : ''}`}
                        onClick={() => setExpression(name)}
                      >
                        <kbd>{i + 1}</kbd>
                        <span>{t[name]}</span>
                      </button>
                    ))}
                  </div>
                  <p className="hint">{t.expressionHint}</p>

                  <label className="toggle-row">
                    <input
                      type="checkbox"
                      checked={prefs.autoIdle}
                      onChange={(e) => setPrefs((cur) => ({ ...cur, autoIdle: e.target.checked }))}
                    />
                    <span>{t.autoIdle}</span>
                  </label>
                </div>

                <div className="card">
                  <div className="card-title">
                    <Sliders size={16} />
                    <span>{t.motions}</span>
                  </div>
                  {motions.length ? (
                    <div className="expr-grid">
                      {motions.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          className="chip-btn"
                          onClick={() => avatarRef.current?.play(m.id)}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="hint">{t.noMotions}</p>
                  )}
                </div>

                {recentAvatars.length > 0 && (
                  <div className="card">
                    <div className="section-label">{t.recentAvatars}</div>
                    <div className="recent-list">
                      {recentAvatars.map((p) => (
                        <button
                          key={p}
                          type="button"
                          className={`recent-item ${avatarFile?.path === p ? 'active' : ''}`}
                          onClick={() => void loadRecentAvatar(p)}
                          title={p}
                        >
                          <FolderOpen size={14} />
                          <span>{p.split(/[\\/]/).pop()}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* TAB 4: LIGHTING */}
            {tab === 'lighting' && (
              <LightingControls
                value={prefs.lighting}
                onChange={(lighting) => setPrefs((cur) => ({ ...cur, lighting }))}
                presets={prefs.presets}
                onApplyPreset={(slot) => {
                  const preset = prefs.presets[slot - 1];
                  if (preset) setPrefs((cur) => ({ ...cur, lighting: { ...preset } }));
                }}
                onSavePreset={(index) =>
                  setPrefs((cur) => ({
                    ...cur,
                    presets: cur.presets.map((p, i) => (i === index ? { ...cur.lighting } : p)),
                  }))
                }
                lang={prefs.lang}
              />
            )}

            {/* TAB 5: OBS & HOTKEYS */}
            {tab === 'obs' && winState && (
              <div className="panel-stack">
                <div className="card">
                  <div className="card-title">
                    <Video size={16} />
                    <span>{t.obsTitle}</span>
                  </div>
                  <p className="hint">{t.obsDesc}</p>

                  <label className="field-col">
                    <span>{t.obsUrl}</span>
                    <div className="copy-row">
                      <input readOnly value={obsUrl} onFocus={(e) => e.target.select()} />
                      <button type="button" className="btn btn-small" onClick={() => copyText('obs', obsUrl)}>
                        <Copy size={13} />
                        <span>{copiedWhich === 'obs' ? t.copied : t.copy}</span>
                      </button>
                      <a className="btn btn-small" href={obsUrl} target="_blank" rel="noreferrer">
                        <ExternalLink size={13} />
                      </a>
                    </div>
                  </label>
                </div>

                <div className="card">
                  <div className="card-title">
                    <PinOff size={16} />
                    <span>{t.globalHotkeys}</span>
                  </div>

                  <label className="toggle-row">
                    <input
                      type="checkbox"
                      checked={winState.globalHotkeysEnabled}
                      onChange={(e) => void window.desktopAPI.setGlobalHotkeys(e.target.checked)}
                    />
                    <span>{t.globalHotkeys}</span>
                  </label>

                  <div className="hotkey-table">
                    {t.hotkeyList.map(([combo, desc]) => (
                      <div className="hotkey-row" key={combo}>
                        <kbd>{combo}</kbd>
                        <span>{desc}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="card">
                  <div className="card-title">
                    <Sliders size={16} />
                    <span>{t.remoteTitle}</span>
                  </div>

                  <label className="field-col">
                    <span>POST Endpoint</span>
                    <div className="copy-row">
                      <input
                        readOnly
                        value={`${winState.obsBaseUrl}/api/expression`}
                        onFocus={(e) => e.target.select()}
                      />
                      <button
                        type="button"
                        className="btn btn-small"
                        onClick={() => copyText('exprUrl', `${winState.obsBaseUrl}/api/expression`)}
                      >
                        {copiedWhich === 'exprUrl' ? t.copied : t.copy}
                      </button>
                    </div>
                  </label>

                  <label className="field-col">
                    <span>{t.remoteToken}</span>
                    <div className="copy-row">
                      <input readOnly value={winState.remoteToken} onFocus={(e) => e.target.select()} />
                      <button
                        type="button"
                        className="btn btn-small"
                        onClick={() => copyText('token', winState.remoteToken)}
                      >
                        {copiedWhich === 'token' ? t.copied : t.copy}
                      </button>
                    </div>
                  </label>

                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => void window.desktopAPI.regenerateToken()}
                  >
                    {t.regenerate}
                  </button>
                </div>
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
