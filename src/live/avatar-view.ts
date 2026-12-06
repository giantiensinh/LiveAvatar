import { loadMeshAvatar, PARAMS, type AvatarSource, type LightingSettings, type MeshAvatar } from 'mesh-avatar';

export const neutralParameters: Record<string, number> = Object.fromEntries(
  PARAMS.map((param) => [param.id, param.def])
);

export interface AvatarViewConfig {
  source: AvatarSource;
  fit: 'contain' | 'cover';
  idle: boolean;
  lighting?: LightingSettings;
}

export async function createAvatarView(
  canvas: HTMLCanvasElement,
  config: AvatarViewConfig,
  beforeFrame?: (avatar: MeshAvatar, now: number, dt: number) => void,
  afterFrame?: (avatar: MeshAvatar, now: number) => void
) {
  canvas.dataset.state = 'loading';
  const avatar = await loadMeshAvatar(canvas, config.source, {
    manual: true,
    fit: config.fit,
    preserveMouthForm: true,
  });

  if (!canvas.isConnected) {
    avatar.destroy();
    throw new Error('Avatar canvas detached during load');
  }

  if (config.lighting) avatar.setLighting(config.lighting);
  avatar.setAutoIdle(config.idle);
  avatar.setAutoMotion(config.idle);
  if (!config.idle) avatar.setParameters(neutralParameters);
  canvas.dataset.state = 'ready';

  let raf = 0;
  let previous = performance.now();
  let lastPaint = previous;

  const update = (now: number, draw = true) => {
    const dt = Math.min(0.05, Math.max(0.001, (now - previous) / 1000));
    previous = now;
    beforeFrame?.(avatar, now, dt);
    if (draw) avatar.advance(dt, 1 / dt);
    else avatar.advanceParameters(dt);
    afterFrame?.(avatar, now);
  };

  const frame = (now: number) => {
    lastPaint = now;
    update(now, true);
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);

  return {
    avatar,
    paintPaused(now: number) {
      return now - lastPaint > 1000;
    },
    updateIfStalled(now: number) {
      if (now - previous >= 1000 / 30 - 2) update(now, false);
    },
    destroy() {
      cancelAnimationFrame(raf);
      avatar.destroy();
    },
  };
}
