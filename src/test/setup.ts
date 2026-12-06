// Test harness setup: jsdom lacks Worker / blob URLs; App.tsx constructs a
// module Worker for the clock tick inside the avatar-loading effect.

class MockWorker {
    onmessage: ((e: MessageEvent) => void) | null = null;
    onerror: ((e: unknown) => void) | null = null;
    constructor(_url: URL, _opts?: { type?: string }) { }
    postMessage(_data: unknown, _transfer?: unknown[]) { }
    addEventListener(_type: string, _cb: unknown) { }
    removeEventListener(_type: string, _cb: unknown) { }
    terminate() { }
}

(globalThis as unknown as { Worker: unknown }).Worker = MockWorker;

const URLAny = URL as unknown as Record<string, unknown>;
if (!URLAny.createObjectURL) {
    URLAny.createObjectURL = () => 'blob:mock';
    URLAny.revokeObjectURL = () => undefined;
}
