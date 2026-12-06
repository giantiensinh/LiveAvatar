/**
 * stream.ts mounting regression guard (OBS stream page path)
 *
 * Validates: Requirements 3.3, 3.4
 *
 * stream.ts runs its mounting logic as an import side effect, so this test
 * mocks EventSource, mounts a `#avatar` canvas in the DOM, mocks the avatar
 * loader to record what it receives, then dynamically imports stream.ts and
 * asserts the OBS path still mounts the avatar on the `#avatar` canvas with
 * the `/avatar.mavatar` source.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

const streamHarness = vi.hoisted(() => ({
    /** Arguments of every createAvatarView call made by stream.ts. */
    calls: [] as { canvas: unknown; opts: { source: string; fit: string; idle: boolean } }[],
    /** EventSource URLs constructed by stream.ts. */
    eventSources: [] as string[],
}));

vi.mock('./live/avatar-view', () => ({
    createAvatarView: async (
        canvas: unknown,
        opts: { source: string; fit: string; idle: boolean }
    ) => {
        streamHarness.calls.push({ canvas, opts });
        return {
            avatar: {
                setLighting: () => undefined,
                setAutoIdle: () => undefined,
                setAutoMotion: () => undefined,
                setParameters: () => undefined,
            },
            paintPaused: () => false,
            updateIfStalled: () => undefined,
            destroy: () => undefined,
        };
    },
    neutralParameters: {} as Record<string, number>,
}));

class MockEventSource {
    constructor(public url: string) {
        streamHarness.eventSources.push(url);
    }
    addEventListener(_type: string, _cb: (ev: unknown) => void) {
        // listeners are never fired in this test
    }
    close() { }
}

describe('stream.ts mounts the avatar on the #avatar canvas with /avatar.mavatar (preservation)', () => {
    afterEach(() => {
        document.body.innerHTML = '';
    });

    it('on import, calls the avatar loader once with the #avatar canvas and the /avatar.mavatar source', async () => {
        (globalThis as unknown as { EventSource: unknown }).EventSource = MockEventSource;

        // The OBS stream page provides a <canvas id="avatar"> before the module loads.
        const canvas = document.createElement('canvas');
        canvas.id = 'avatar';
        document.body.appendChild(canvas);

        try {
            await import('./stream');
        } catch (err) {
            throw new Error(`stream.ts failed to mount: ${String(err)}`);
        }

        // The avatar loader was called exactly once at mount time.
        expect(streamHarness.calls).toHaveLength(1);

        // Bound to the #avatar canvas that was in the DOM.
        expect(streamHarness.calls[0].canvas).toBe(canvas);

        // Loaded from the /avatar.mavatar source (cache-busting query allowed).
        expect(streamHarness.calls[0].opts.source).toMatch(/^\/avatar\.mavatar\?t=\d+$/);

        // The SSE subscription to the local event bus is unchanged.
        expect(streamHarness.eventSources).toContain('/events');
    });
});
