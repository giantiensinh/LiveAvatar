/**
 * Bug condition exploration test — Property 1: Bug Condition
 * "Avatar bound to the mounted canvas"
 *
 * Validates: Requirements 1.1, 1.2, 1.3, 1.4
 *
 * These tests are EXPECTED TO FAIL on unfixed code — the failure is the
 * counterexample that demonstrates the bug exists (the avatar view stays
 * bound to a detached canvas after a mode change / on startup in overlay).
 *
 * isBugCondition: mountedCanvas !== boundCanvas, where
 *   - boundCanvas   = the canvas element passed to the avatar loader (createAvatarView)
 *   - mountedCanvas = document.querySelector('canvas.avatar-canvas') after the mode change
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';
import type { OverlayConfig, WindowStateInfo } from '../electron/types';
import { App } from './App';

// ---------------------------------------------------------------------------
// Module mocks
// ---------------------------------------------------------------------------

/** Records which canvas element the avatar loader receives, across calls. */
const avatarHarness = vi.hoisted(() => ({
    createCalls: [] as unknown[],
    destroyed: 0,
    reset() {
        avatarHarness.createCalls = [];
        avatarHarness.destroyed = 0;
    },
}));

vi.mock('mesh-avatar', () => ({
    DEFAULT_LIGHTING: {
        enabled: true,
        x: 1,
        y: 2,
        z: 3,
        color: 0xffffff,
        strength: 1,
        intensity: 1,
        ambient: 0.5,
        mode: 'soft',
        shadow: true,
        reach: 1,
        ambientColor: 0x404040,
        softness: 0.5,
        specular: 0.5,
        rim: 0.5,
        detail: 0.5,
    },
    LIVE_EXPRESSIONS: ['neutral', 'smile', 'shy', 'surprise', 'halfLidded', 'angry', 'sad', 'wink'],
    colorHex: (c: number) => `#${c.toString(16)}`,
    PARAMS: [],
    loadMeshAvatar: vi.fn(),
}));

vi.mock('./live/avatar-view', () => ({
    // Mirrors the real createAvatarView contract at the module boundary:
    // sets dataset.state on the canvas it receives, resolves after an async load.
    createAvatarView: async (canvas: HTMLCanvasElement) => {
        avatarHarness.createCalls.push(canvas);
        canvas.dataset.state = 'loading';
        // Async load resolved on the microtask queue (harness timing): timers
        // race with waitFor's first synchronous poll after a mode switch.
        await Promise.resolve();
        canvas.dataset.state = 'ready';
        const avatar = {
            motions: [] as { id: string; label: string; idle: boolean }[],
            setLighting: () => undefined,
            setExpression: () => undefined,
            setTalkGain: () => undefined,
            setSwayGain: () => undefined,
            setAutoIdle: () => undefined,
            setAutoMotion: () => undefined,
            setParameters: () => undefined,
            setSpeaking: () => undefined,
            setVoiceLevel: () => undefined,
            getExpression: () => ({ name: 'neutral', active: false }),
            getParameters: () => ({}),
            destroy: () => {
                avatarHarness.destroyed++;
            },
        };
        return {
            avatar,
            paintPaused: () => false,
            updateIfStalled: () => undefined,
            destroy: () => avatar.destroy(),
        };
    },
}));

// ---------------------------------------------------------------------------
// window.desktopAPI mock
// ---------------------------------------------------------------------------

function makeOverlay(): OverlayConfig {
    return {
        corner: 'bottom-right',
        width: 220,
        height: 260,
        marginX: 16,
        marginY: 16,
        customX: null,
        customY: null,
        alwaysOnTop: true,
        positionLocked: false,
        clickThrough: false,
        opacity: 1,
        skipTaskbarInOverlay: true,
    };
}

function makeState(mode: 'studio' | 'overlay'): WindowStateInfo {
    return {
        mode,
        overlay: makeOverlay(),
        globalHotkeysEnabled: true,
        obsBaseUrl: 'http://127.0.0.1:17845',
        remoteToken: 'test-token',
        isMaximized: false,
    };
}

interface DesktopApiOptions {
    /** Mode reported by getState() on startup. */
    initialMode: 'studio' | 'overlay';
    /** Delay before getState() resolves (lets the transient studio render happen first). */
    stateDelayMs?: number;
}

function installDesktopAPI({ initialMode, stateDelayMs = 0 }: DesktopApiOptions) {
    let current: WindowStateInfo = makeState(initialMode);
    const stateListeners = new Set<(s: WindowStateInfo) => void>();

    const api = {
        getState: () =>
            new Promise<WindowStateInfo>((resolve) => {
                setTimeout(() => resolve(current), stateDelayMs);
            }),
        setMode: (mode: 'studio' | 'overlay') =>
            new Promise<WindowStateInfo>((resolve) => {
                current = makeState(mode);
                stateListeners.forEach((cb) => cb(current));
                resolve(current);
            }),
        updateOverlay: vi.fn(() => Promise.resolve(current)),
        moveWindowBy: vi.fn(),
        setWindowPosition: vi.fn(() => Promise.resolve(current)),
        setGlobalHotkeys: vi.fn(() => Promise.resolve(current)),
        regenerateToken: vi.fn(() => Promise.resolve(current)),
        windowMinimize: vi.fn(),
        windowMaximizeToggle: vi.fn(() => Promise.resolve(false)),
        windowClose: vi.fn(),
        openAvatarDialog: vi.fn(() => Promise.resolve(null)),
        loadAvatarPath: vi.fn(() => Promise.resolve(null)),
        getInitialAvatar: vi.fn(() =>
            Promise.resolve({
                path: 'C:\\avatars\\yuki.mavatar',
                name: 'yuki.mavatar',
                bytes: new Uint8Array([1, 2, 3, 4]),
            })
        ),
        getRecentAvatars: vi.fn(() => Promise.resolve(['C:\\avatars\\yuki.mavatar'])),
        setCurrentAvatarBytes: vi.fn(),
        publishObsPose: vi.fn(),
        publishObsLighting: vi.fn(),
        publishObsView: vi.fn(),
        onStateChange: (cb: (s: WindowStateInfo) => void) => {
            stateListeners.add(cb);
            return () => stateListeners.delete(cb);
        },
        onRemoteExpression: () => () => undefined,
        onRemotePreset: () => () => undefined,
        onCalibrateCommand: () => () => undefined,
    };

    (window as unknown as { desktopAPI: unknown }).desktopAPI = api;
    return api;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function mountedCanvas(): HTMLCanvasElement | null {
    return document.querySelector('canvas.avatar-canvas');
}

function boundCanvas(): HTMLCanvasElement | null {
    const calls = avatarHarness.createCalls as HTMLCanvasElement[];
    return calls.length ? calls[calls.length - 1] : null;
}

/** Wait until the avatar view has finished its async load (dataset ready on the bound canvas). */
async function waitForAvatarReady() {
    await waitFor(() => {
        const bound = boundCanvas();
        expect(bound).not.toBeNull();
        expect(bound!.dataset.state).toBe('ready');
    });
}

async function switchMode(api: { setMode: (m: 'studio' | 'overlay') => Promise<WindowStateInfo> }, mode: 'studio' | 'overlay') {
    await act(async () => {
        await api.setMode(mode);
    });
}

// ---------------------------------------------------------------------------
// Tests — each encodes the expected (post-fix) behavior; on unfixed code
// these FAIL, which is the counterexample proving the bug exists.
// ---------------------------------------------------------------------------

describe('Bug condition: avatar bound to the mounted canvas (Property 1)', () => {
    beforeEach(() => {
        avatarHarness.reset();
        window.localStorage.clear();
        document.body.innerHTML = '';
    });

    afterEach(() => {
        document.body.innerHTML = '';
        delete (window as unknown as { desktopAPI?: unknown }).desktopAPI;
    });

    it('Test 1 (switch studio -> overlay): after setMode("overlay"), the avatar view is bound to the overlay canvas mounted in the DOM and that canvas is ready', async () => {
        const api = installDesktopAPI({ initialMode: 'studio' });
        render(<App />);

        // Studio mode settles and the avatar binds to the studio canvas.
        await waitForAvatarReady();
        const studioCanvas = mountedCanvas();
        expect(studioCanvas).not.toBeNull();
        expect(boundCanvas()).toBe(studioCanvas);

        // Switch to overlay (main process pushes new state via onStateChange).
        await switchMode(api, 'overlay');

        // Overlay canvas mounts.
        const overlayCanvas = await waitFor(() => {
            const c = document.querySelector('.overlay-canvas-wrap canvas.avatar-canvas');
            expect(c).not.toBeNull();
            return c as HTMLCanvasElement;
        });

        // EXPECTED (post-fix): the last canvas passed to the avatar loader is the
        // overlay canvas currently in the DOM, and it is ready.
        // UNFIXED CODE: boundCanvas is the detached studio element -> FAIL.
        expect(boundCanvas()).toBe(overlayCanvas);
        expect(overlayCanvas.dataset.state).toBe('ready');
    });

    it('Test 2 (startup with persisted mode overlay): the avatar binds to the overlay canvas, not the transient studio canvas', async () => {
        // getState() resolves 'overlay' after a delay, after the transient studio
        // render has already bound the view (mirrors persisted-config startup).
        installDesktopAPI({ initialMode: 'overlay', stateDelayMs: 50 });
        render(<App />);

        // Transient studio render binds the view first (bug condition input).
        await waitForAvatarReady();
        expect(mountedCanvas()).not.toBeNull();

        // Overlay state arrives; the overlay canvas mounts.
        const overlayCanvas = await waitFor(() => {
            const c = document.querySelector('.overlay-canvas-wrap canvas.avatar-canvas');
            expect(c).not.toBeNull();
            return c as HTMLCanvasElement;
        });

        // EXPECTED (post-fix): the bound canvas is the mounted overlay canvas.
        // UNFIXED CODE: boundCanvas is the detached studio element -> FAIL.
        expect(boundCanvas()).toBe(overlayCanvas);
        expect(overlayCanvas.dataset.state).toBe('ready');
    });

    it('Test 3 (switch back studio -> overlay -> studio): the studio canvas after returning is the bound canvas', async () => {
        const api = installDesktopAPI({ initialMode: 'studio' });
        render(<App />);

        await waitForAvatarReady();
        const initialStudioCanvas = mountedCanvas();
        expect(initialStudioCanvas).not.toBeNull();

        await switchMode(api, 'overlay');
        await waitFor(() => {
            expect(document.querySelector('.overlay-canvas-wrap canvas.avatar-canvas')).not.toBeNull();
        });

        await switchMode(api, 'studio');
        const backStudioCanvas = await waitFor(() => {
            const c = document.querySelector('.stage-viewport canvas.avatar-canvas');
            expect(c).not.toBeNull();
            return c as HTMLCanvasElement;
        });

        // The studio canvas is a NEW element after the round trip.
        expect(backStudioCanvas).not.toBe(initialStudioCanvas);

        // EXPECTED (post-fix): the view is bound to the (re)mounted studio canvas.
        // UNFIXED CODE: boundCanvas is the original detached studio element -> FAIL.
        expect(boundCanvas()).toBe(backStudioCanvas);
        expect(backStudioCanvas.dataset.state).toBe('ready');
    });
});
