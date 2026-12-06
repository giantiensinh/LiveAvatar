/**
 * Preservation property tests — Property 2: Preservation
 * "Non-rebinding behavior unchanged"
 *
 * Validates: Requirements 3.1, 3.2, 3.3, 3.4
 *
 * These tests are EXPECTED TO PASS on UNFIXED code — they capture the
 * baseline behavior that the fix must preserve (studio-only binding,
 * avatar/fit reload destroys + recreates on the same canvas, in-mode
 * interactions never rebind).
 *
 * Invariants (studio-only session, no mode change):
 *   - bound canvas identity === mounted studio canvas identity
 *   - createAvatarView call count never changes (stays 1)
 *   - view never destroyed while avatarFile/fit unchanged
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, waitFor } from '@testing-library/react';
import type { OverlayConfig, WindowStateInfo } from '../electron/types';
import { App } from './App';

// ---------------------------------------------------------------------------
// Module mocks (same pattern as src/App.bug.test.tsx)
// ---------------------------------------------------------------------------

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
    createAvatarView: async (canvas: HTMLCanvasElement) => {
        avatarHarness.createCalls.push(canvas);
        canvas.dataset.state = 'loading';
        await new Promise((resolve) => setTimeout(resolve, 10));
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

// Real media captures would call getUserMedia (absent in jsdom) when the
// camera/mic toggle buttons are clicked during the random interactions.
vi.mock('./live/media', () => ({
    CameraCapture: class {
        start() {
            return Promise.resolve();
        }
        stop() { }
    },
    MicrophoneCapture: class {
        start() {
            return Promise.resolve();
        }
        stop() { }
        level() {
            return 0;
        }
    },
}));

// ---------------------------------------------------------------------------
// window.desktopAPI mock (studio session)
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

function makeAvatarFile(tag: string) {
    return {
        path: `C:\\avatars\\${tag}.mavatar`,
        name: `${tag}.mavatar`,
        bytes: new Uint8Array([1, 2, 3, 4]),
    };
}

function installDesktopAPI() {
    const current: WindowStateInfo = makeState('studio');
    const stateListeners = new Set<(s: WindowStateInfo) => void>();
    let dialogCalls = 0;

    const api = {
        getState: () => Promise.resolve(current),
        setMode: (mode: 'studio' | 'overlay') => {
            const next = makeState(mode);
            stateListeners.forEach((cb) => cb(next));
            return Promise.resolve(next);
        },
        updateOverlay: vi.fn(() => Promise.resolve(current)),
        moveWindowBy: vi.fn(),
        setWindowPosition: vi.fn(() => Promise.resolve(current)),
        setGlobalHotkeys: vi.fn(() => Promise.resolve(current)),
        regenerateToken: vi.fn(() => Promise.resolve(current)),
        windowMinimize: vi.fn(),
        windowMaximizeToggle: vi.fn(() => Promise.resolve(false)),
        windowClose: vi.fn(),
        // 2nd dialog call returns a DIFFERENT avatar file (drives rebind test)
        openAvatarDialog: vi.fn(() => {
            dialogCalls++;
            return Promise.resolve(makeAvatarFile(dialogCalls === 1 ? 'yuki' : 'second'));
        }),
        loadAvatarPath: vi.fn(() => Promise.resolve(null)),
        getInitialAvatar: vi.fn(() => Promise.resolve(makeAvatarFile('yuki'))),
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

const q = (sel: string) => document.querySelector(sel) as HTMLElement | null;
const qall = <T extends Element = Element>(sel: string) => Array.from(document.querySelectorAll<T>(sel));

// Tab order in the sidebar: 0=tracking, 1=overlay(framing), 2=expression, 3=lighting, 4=obs
const TAB_TRACKING = 0;
const TAB_OVERLAY = 1;
const TAB_LIGHTING = 3;

/** Click a sidebar tab and WAIT for React to flush the re-render (own act scope). */
async function clickTab(index: number) {
    const tabs = qall('.tab-btn');
    const btn = tabs[index];
    if (!btn) return;
    await act(async () => {
        fireEvent.click(btn);
    });
}

const INTERACTIONS = [
    'expression',
    'lang',
    'tab',
    'scale',
    'offsetX',
    'offsetY',
    'lighting',
    'camera',
    'mic',
    'mirror',
    'preview',
] as const;

type Interaction = (typeof INTERACTIONS)[number];

/** Apply one random in-mode (non-rebinding) interaction in studio mode. */
async function applyInteraction(kind: Interaction, rand: () => number) {
    switch (kind) {
        case 'expression': {
            const chips = qall('.expr-chip');
            await act(async () => {
                fireEvent.click(chips[Math.floor(rand() * chips.length)]);
            });
            break;
        }
        case 'lang': {
            const btn = q('.tb-lang')!;
            await act(async () => {
                fireEvent.click(btn);
            });
            break;
        }
        case 'tab': {
            const tabs = qall('.tab-btn');
            await clickTab(Math.floor(rand() * tabs.length));
            break;
        }
        case 'scale': {
            await clickTab(TAB_OVERLAY);
            const el = q('.panel-stack input[type=range][min="0.5"]');
            if (!el) throw new Error('scale slider not found after opening the overlay tab');
            await act(async () => {
                fireEvent.input(el, { target: { value: String(0.5 + rand() * 2) } });
            });
            break;
        }
        case 'offsetX':
        case 'offsetY': {
            await clickTab(TAB_OVERLAY);
            const els = qall('.panel-stack input[type=range][min="-200"]');
            const el = els[kind === 'offsetX' ? 0 : 1];
            if (!el) throw new Error(`offset slider not found (got ${els.length})`);
            await act(async () => {
                fireEvent.input(el, { target: { value: String(Math.round((rand() * 2 - 1) * 200)) } });
            });
            break;
        }
        case 'lighting': {
            await clickTab(TAB_LIGHTING);
            const el = q('.panel-stack input[type=range]');
            if (!el) throw new Error('lighting slider not found');
            await act(async () => {
                fireEvent.input(el, { target: { value: String(0.1 + rand() * 1.8) } });
            });
            break;
        }
        case 'camera': {
            await clickTab(TAB_TRACKING);
            const btn = q('.panel-stack .card .btn-row .btn') as HTMLButtonElement | null;
            if (btn && !btn.disabled) {
                await act(async () => {
                    fireEvent.click(btn);
                });
            }
            break;
        }
        case 'mic': {
            await clickTab(TAB_TRACKING);
            const card = qall('.panel-stack .card')[1];
            const cb = card?.querySelector('.toggle-row input') as HTMLInputElement | null;
            if (cb && !cb.disabled) {
                await act(async () => {
                    fireEvent.click(cb);
                });
            }
            break;
        }
        case 'mirror':
        case 'preview': {
            await clickTab(TAB_TRACKING);
            const cbs = qall('.panel-stack .card')[0]?.querySelectorAll('.toggle-row input');
            const cb = cbs?.[kind === 'mirror' ? 0 : 1] as HTMLInputElement | undefined;
            if (cb) {
                await act(async () => {
                    fireEvent.click(cb);
                });
            }
            break;
        }
    }
}

function mountedStudioCanvas(): HTMLCanvasElement | null {
    return document.querySelector('.stage-viewport canvas.avatar-canvas');
}

function boundCanvas(): HTMLCanvasElement | null {
    const calls = avatarHarness.createCalls as HTMLCanvasElement[];
    return calls.length ? calls[calls.length - 1] : null;
}

async function waitForAvatarReady() {
    await waitFor(() => {
        const bound = boundCanvas();
        expect(bound).not.toBeNull();
        expect(bound!.dataset.state).toBe('ready');
    });
}

/** Deterministic PRNG (mulberry32) — property-based random sequences. */
function mulberry32(seed: number) {
    let a = seed >>> 0;
    return () => {
        a |= 0;
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** The core preservation invariant for a studio-only session. */
function expectPreserved(initialCanvas: HTMLCanvasElement) {
    const mounted = mountedStudioCanvas();
    expect(mounted).toBe(initialCanvas);
    expect(avatarHarness.createCalls).toHaveLength(1);
    expect(avatarHarness.createCalls[0]).toBe(initialCanvas);
    expect(avatarHarness.destroyed).toBe(0);
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('Preservation: non-rebinding behavior unchanged (Property 2)', () => {
    beforeEach(() => {
        avatarHarness.reset();
        window.localStorage.clear();
        document.body.innerHTML = '';
    });

    afterEach(() => {
        document.body.innerHTML = '';
        delete (window as unknown as { desktopAPI?: unknown }).desktopAPI;
    });

    it('studio-only session: createAvatarView called exactly once with the mounted studio canvas and the view is never destroyed', async () => {
        installDesktopAPI();
        render(<App />);

        await waitForAvatarReady();
        const canvas = mountedStudioCanvas();
        expect(canvas).not.toBeNull();
        expect(boundCanvas()).toBe(canvas);
        expect(avatarHarness.createCalls).toHaveLength(1);
        expect(avatarHarness.destroyed).toBe(0);

        // Let re-renders settle (prefs persistence, OBS publishing, etc.)
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 100));
        });

        // Still bound to the same canvas, still exactly one view, never destroyed.
        expectPreserved(canvas as HTMLCanvasElement);
        expect((canvas as HTMLCanvasElement).dataset.state).toBe('ready');
    });

    it('property: random in-mode interaction sequences (no mode change) never change the bound canvas identity or the createAvatarView call count', async () => {
        // Property-based: several seeded random interaction sequences.
        for (let seed = 1; seed <= 8; seed++) {
            avatarHarness.reset();
            window.localStorage.clear();
            document.body.innerHTML = '';

            installDesktopAPI();
            const { unmount } = render(<App />);
            await waitForAvatarReady();

            const initialCanvas = mountedStudioCanvas() as HTMLCanvasElement;
            expect(initialCanvas).not.toBeNull();

            const rand = mulberry32(seed * 7919);
            const steps = 5 + Math.floor(rand() * 11); // 5..15 interactions
            for (let step = 0; step < steps; step++) {
                const kind = INTERACTIONS[Math.floor(rand() * INTERACTIONS.length)];
                await act(async () => {
                    await applyInteraction(kind, rand);
                });
                // Invariant holds after EVERY interaction.
                expectPreserved(initialCanvas);
            }

            // The mounted canvas is ready and is the bound canvas.
            expect(initialCanvas.dataset.state).toBe('ready');
            expect(boundCanvas()).toBe(initialCanvas);

            unmount();
        }
    });

    it('changing fit destroys the old view and creates a new one on the SAME mounted canvas', async () => {
        installDesktopAPI();
        render(<App />);

        await waitForAvatarReady();
        const canvas = mountedStudioCanvas() as HTMLCanvasElement;
        expect(avatarHarness.createCalls).toHaveLength(1);
        expect(avatarHarness.destroyed).toBe(0);

        // Go to the framing card and switch fit contain -> cover.
        await act(async () => {
            fireEvent.click(qall('.tab-btn')[TAB_OVERLAY]);
        });
        const framingCard = qall('.panel-stack .card')[1];
        const fitSelect = framingCard?.querySelector('select') as HTMLSelectElement | null;
        expect(fitSelect?.value).toBe('contain');
        await act(async () => {
            fireEvent.change(fitSelect!, { target: { value: 'cover' } });
        });

        // Old view destroyed, new view created on the SAME canvas element.
        await waitFor(() => {
            expect(avatarHarness.createCalls).toHaveLength(2);
        });
        expect(avatarHarness.destroyed).toBe(1);
        expect(avatarHarness.createCalls[1]).toBe(canvas);
        await waitForAvatarReady();
        expect(mountedStudioCanvas()).toBe(canvas);
        expect(canvas.dataset.state).toBe('ready');
    });

    it('changing avatarFile destroys the old view and creates a new one on the SAME mounted canvas', async () => {
        const api = installDesktopAPI();
        render(<App />);

        await waitForAvatarReady();
        const canvas = mountedStudioCanvas() as HTMLCanvasElement;
        expect(avatarHarness.createCalls).toHaveLength(1);

        // Load a different avatar through the titlebar "open" button
        // (openAvatarDialog returns a different file on the 2nd call).
        await act(async () => {
            fireEvent.click(q('.titlebar-actions .tb-btn')!);
        });
        await waitFor(() => {
            expect(avatarHarness.createCalls).toHaveLength(2);
        });
        expect(avatarHarness.destroyed).toBe(1);
        expect(avatarHarness.createCalls[1]).toBe(canvas);
        await waitForAvatarReady();
        expect(mountedStudioCanvas()).toBe(canvas);
        expect(canvas.dataset.state).toBe('ready');

        expect(api.openAvatarDialog).toHaveBeenCalled();
    });
});
