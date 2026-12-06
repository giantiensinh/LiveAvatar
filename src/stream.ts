import type { LightingSettings, MeshAvatar } from 'mesh-avatar';
import { createAvatarView, neutralParameters } from './live/avatar-view';
import { LivePose } from './live/protocol';

const canvas = document.querySelector<HTMLCanvasElement>('#avatar')!;
const pose = new LivePose();

let currentView = {
  background: 'transparent',
  fit: 'contain' as 'contain' | 'cover',
  scale: 1,
  offsetX: 0,
  offsetY: 0,
  idle: true,
};
let currentLighting: LightingSettings | undefined;
let currentAvatar: MeshAvatar | undefined;
let destroyView: (() => void) | undefined;

function applyViewStyle() {
  document.documentElement.style.background = currentView.background;
  document.body.style.background = currentView.background;
  canvas.style.transform = `translate(${currentView.offsetX}px, ${currentView.offsetY}px) scale(${currentView.scale})`;
}

async function mountAvatar() {
  destroyView?.();
  destroyView = undefined;
  currentAvatar = undefined;

  try {
    const view = await createAvatarView(
      canvas,
      {
        source: `/avatar.mavatar?t=${Date.now()}`,
        fit: currentView.fit,
        idle: currentView.idle,
        lighting: currentLighting,
      },
      (avatar, now, dt) => {
        const sampled = pose.sample(now, dt);
        canvas.dataset.live = sampled.active ? 'active' : 'idle';
        avatar.setAutoIdle(currentView.idle && !sampled.active);
        avatar.setAutoMotion(currentView.idle && !sampled.active);
        if (currentView.idle) {
          avatar.setParameters(sampled.params, sampled.weight);
        } else {
          const params = { ...neutralParameters };
          for (const [key, value] of Object.entries(sampled.params)) {
            params[key] = (params[key] ?? 0) * (1 - sampled.weight) + value * sampled.weight;
          }
          avatar.setParameters(params);
        }
      }
    );
    currentAvatar = view.avatar;
    if (currentLighting) currentAvatar.setLighting(currentLighting);
    destroyView = () => view.destroy();
  } catch {
    canvas.dataset.state = 'error';
  }
}

const events = new EventSource('/events');

events.addEventListener('pose', (ev) => {
  try {
    pose.receive(JSON.parse((ev as MessageEvent).data), performance.now());
  } catch {
    // ignore malformed frame
  }
});

events.addEventListener('lighting', (ev) => {
  try {
    currentLighting = JSON.parse((ev as MessageEvent).data) as LightingSettings;
    currentAvatar?.setLighting(currentLighting);
  } catch {
    // ignore
  }
});

events.addEventListener('view', (ev) => {
  try {
    const next = JSON.parse((ev as MessageEvent).data) as Partial<typeof currentView>;
    const fitChanged = next.fit && next.fit !== currentView.fit;
    currentView = { ...currentView, ...next };
    applyViewStyle();
    if (fitChanged) {
      void mountAvatar();
    }
  } catch {
    // ignore
  }
});

events.addEventListener('avatar-reloaded', () => {
  void mountAvatar();
});

applyViewStyle();
void mountAvatar();

window.addEventListener('pagehide', () => {
  events.close();
  destroyView?.();
});
