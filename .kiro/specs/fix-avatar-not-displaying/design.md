# fix-avatar-not-displaying Bugfix Design

## Overview

The avatar (yuki.mavatar) does not display on screen. Verified at runtime (CDP): in studio mode with no mode switch, the avatar loads and renders (canvas 842x651, ~48% opaque pixels). After any window-mode transition (studio ↔ overlay), or on startup with persisted mode `overlay`, the canvas in the DOM is a fresh blank element (default 300x150, no WebGL content) while the avatar view keeps rendering into a detached canvas. The fix re-binds the avatar view to the canvas element that is currently mounted, by making the canvas element part of the avatar-loading effect's dependencies (callback-ref state pattern), and by destroying any view bound to a detached element.

## Glossary

- **Bug_Condition (C)**: The state where the canvas element currently mounted in the DOM is not the element that owns the active WebGL avatar view — i.e., the mounted canvas is blank because React replaced the canvas on a mode switch without the avatar-loading effect re-running.
- **Property (P)**: The desired behavior — for the mounted canvas, the avatar view is (re)created and drawing, so pixels are visible.
- **Preservation**: All behavior outside the canvas rebinding path must stay identical: studio-only rendering, tracking/expression pipeline, OBS `stream.html` page, avatar (re)loading on avatarFile/fit change.
- **`createAvatarView`**: Function in `src/live/avatar-view.ts` that loads a `MeshAvatar` onto a given canvas and runs the rAF loop.
- **Avatar loading effect**: The `useEffect` in `src/App.tsx` keyed on `[avatarFile, prefs.fit]` that calls `createAvatarView(canvasRef.current, ...)`.
- **Mode transition**: `winState.mode` changing between `studio` and `overlay` (via `setMode` IPC or persisted config on startup), which renders a different canvas element (both use `canvasRef`).
- **F / F'**: The render-binding behavior of `App.tsx` before / after the fix.

## Bug Details

### Bug Condition

The bug manifests when the `<canvas ref={canvasRef}>` element rendered for the current mode is replaced by a different canvas element (mode switch, or initial studio render followed by overlay state arriving), while the avatar view remains bound to the old element. The `App.tsx` effect captures `canvasRef.current` at run time; because neither `avatarFile` nor `prefs.fit` changes on a mode switch, the effect never re-runs and never re-binds.

**Formal Specification:**
```
FUNCTION isBugCondition(S)
  INPUT: S of type RenderState { mode, mountedCanvas, boundCanvas }
  OUTPUT: boolean

  RETURN S.mountedCanvas !== NULL
         AND S.boundCanvas !== NULL
         AND S.mountedCanvas !== S.boundCanvas
END FUNCTION
```

For the startup-in-overlay path: first render has `mode = studio` (winState null), effect starts loading with the studio canvas; `getState()` resolves with `mode = overlay`; overlay canvas mounts; `isBugCondition` becomes true and stays true for the whole session.

### Examples

- Studio → overlay via toolbar button or Ctrl+Shift+M: overlay window appears (300x150-class window sized 220x260) with a blank canvas; `canvas.dataset.state` is undefined on the mounted canvas; drawing buffer has 0 opaque pixels. The detached canvas still receives rAF frames.
- Overlay → studio: studio viewport shows the checkerboard background but no avatar; the replacement canvas is 300x150 with no content.
- Startup with persisted `mode: 'overlay'`: transient studio render binds the view, then overlay mounts; the overlay shows nothing from launch.
- No mode switch at all (fresh config, studio): avatar displays correctly — this is the preservation baseline.

## Expected Behavior

### Preservation Requirements

**Unchanged Behaviors:**
- Studio-only sessions load yuki.mavatar and render exactly as today (no mode switch ⇒ no rebinding happens).
- Camera / mic / tracking pipeline (`media.ts`, `tracking-worker.js`, `tracking.ts`) is untouched.
- Expressions, lighting presets, keyboard shortcuts, and OBS publishing (`publishObsPose` etc.) keep working.
- `stream.ts` / `stream.html` own their own canvas and are not part of this fix.
- Avatar (re)load on `avatarFile` or `prefs.fit` change keeps working (view destroy + recreate path already exists for that).

**Scope:**
All code paths that do NOT change the identity of the mounted canvas are completely unaffected. This includes:
- In-mode interactions (drag, zoom, expression chips, lighting).
- The tracking worker and media capture.
- The local HTTP server, SSE events, and the OBS stream page.

## Hypothesized Root Cause

Confirmed by runtime inspection (not merely hypothesized):

1. **Canvas element identity is not a dependency of the avatar-loading effect**: `App.tsx` renders two different `<canvas ref={canvasRef}>` elements (studio branch at ~line 598, overlay branch at ~line 456). The loading effect's dependency array is `[avatarFile, prefs.fit]`. When mode changes, React unmounts one canvas and mounts the other; the effect does not re-run; `createAvatarView`'s rAF loop keeps drawing into the detached canvas.
2. **`canvasRef.current` is captured only once per effect run**: the `createAvatarView(canvasRef.current, ...)` call sites see whichever canvas existed when the effect ran.
3. **Startup ordering**: `winState` starts `null` ⇒ first paint is always the studio render; when the persisted mode is `overlay`, the overlay canvas replaces the studio canvas after `getState()` resolves, hitting the same stale binding.
4. **No cleanup on canvas detach**: `view.destroy()` only runs on effect cleanup (avatarFile/fit change), never when the canvas element itself is replaced.

## Correctness Properties

Property 1: Bug Condition - Avatar bound to the mounted canvas

_For any_ render state where the canvas element mounted in the DOM differs from the canvas bound to the active avatar view (isBugCondition returns true), the fixed App SHALL, after re-render, have the avatar view bound to the currently mounted canvas — recreating the view when necessary — such that the mounted canvas has `dataset.state` `ready` and a non-blank drawing buffer, making the avatar visible.

**Validates: Requirements 2.1, 2.2, 2.3, 2.4**

Property 2: Preservation - Non-rebinding behavior unchanged

_For any_ interaction that does not change the identity of the mounted canvas (no mode switch; in-mode interactions, tracking, expressions, lighting, avatar/fit changes, OBS stream page), the fixed App SHALL produce exactly the same behavior as the original, preserving studio rendering, the tracking pipeline, expression/lighting control, and the OBS stream output.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4**

## Fix Implementation

### Changes Required

**File**: `src/App.tsx`

**Function**: avatar-loading `useEffect` (and canvas ref handling)

**Specific Changes**:

1. **Track the canvas element as state**: replace the plain `useRef<HTMLCanvasElement>` used to mount the avatar with a callback-ref + state pair (e.g., `const [avatarCanvas, setAvatarCanvas] = useState<HTMLCanvasElement | null>(null)` plus `ref={setAvatarCanvas}` on both canvas elements), so a canvas swap triggers a re-render.
2. **Add the canvas to the effect dependencies**: change the dependency array to `[avatarCanvas, avatarFile, prefs.fit]`. When the canvas element changes, the existing cleanup (which already calls `cancelled = true`, terminates the clock worker, and `view.destroy()`) runs, and the effect re-creates the view on the new canvas.
3. **Guard the early return**: the effect currently bails when `!avatarFile || !canvasRef.current`; adapt it to the state-based canvas (e.g., render the empty stage when `avatarCanvas` is null and an avatar file exists is acceptable, since the canvas mounts in the same commit).
4. **Optional hardening (small, low risk)**: in `avatar-view.ts`, after `loadMeshAvatar` resolves, assert `canvas.isConnected`; if the canvas was detached during the async load, fail fast so the outer effect's `cancelled` path destroys it, rather than drawing into a detached canvas (addresses 1.4).
5. **Do not change**: `stream.ts`, `stream.html`, media/tracking pipeline, electron main/preload, vite config — the OBS path and process wiring are correct and must stay untouched.

## Testing Strategy

### Validation Approach

The testing strategy follows a two-phase approach: first, surface counterexamples that demonstrate the bug on unfixed code (DOM-level: mounted canvas is blank / not the bound canvas), then verify the fix re-binds on canvas change and that everything else is unchanged.

A minimal test harness is required first (vitest + jsdom, or vitest browser mode with mocked `mesh-avatar`): mock `createAvatarView`/`loadMeshAvatar` to record which canvas element they receive and to simulate the async load, and mock `window.desktopAPI`.

### Exploratory Bug Condition Checking

**Goal**: Surface counterexamples that demonstrate the bug BEFORE implementing the fix. Confirm or refute the root cause analysis. If we refute, we will need to re-hypothesize.

**Test Plan**: Render `<App>` with a mocked `desktopAPI` whose `getState()` resolves with `mode: 'overlay'` after a tick (startup scenario), and with a scenario that calls `setMode('overlay')` after mount (switch scenario). Record the canvas element passed to `createAvatarView` and the canvas present in the DOM after the mode change.

**Test Cases**:
1. **Mode Switch Test**: mount in studio, invoke `desktopAPI.setMode('overlay')` (mocked to update state), then assert the DOM canvas is the bound canvas. (will fail on unfixed code — bound canvas is the old studio element)
2. **Startup Overlay Test**: `getState()` resolves `overlay`; after settle, the DOM canvas is the bound canvas. (will fail on unfixed code)
3. **Switch-Back Test**: studio → overlay → studio; the studio canvas is the bound canvas. (will fail on unfixed code)
4. **Detached Rendering Test**: after a switch, no rAF/advance calls continue on the old canvas element. (may fail on unfixed code)

**Expected Counterexamples**:
- `createAvatarView` receives studio canvas; DOM contains overlay canvas; `mountedCanvas !== boundCanvas`.
- Possible causes (all confirmed): effect dependency array omits canvas identity; canvasRef captured once; cleanup not tied to canvas swap.

### Fix Checking

**Goal**: Verify that for all inputs where the bug condition holds, the fixed function produces the expected behavior.

**Pseudocode:**
```
FOR ALL modeSequence, initialConfig WHERE isBugCondition(renderState(modeSequence, initialConfig)) DO
  result := App_fixed(modeSequence, initialConfig)
  ASSERT mountedCanvas(result) === boundCanvas(result)
         AND mountedCanvas(result).dataset.state === 'ready'
END FOR
```

### Preservation Checking

**Goal**: Verify that for all inputs where the bug condition does NOT hold, the fixed function produces the same result as the original function.

**Pseudocode:**
```
FOR ALL interaction, initialConfig WHERE NOT isBugCondition(renderState(interaction, initialConfig)) DO
  ASSERT App_original(interaction, initialConfig) ≡ App_fixed(interaction, initialConfig)
END FOR
```

**Testing Approach**: Property-based testing is recommended for preservation checking because:
- It generates many mode/interaction sequences automatically across the input domain
- It catches edge cases that manual unit tests might miss
- It provides strong guarantees that behavior is unchanged for all non-rebinding interactions

**Test Plan**: Observe behavior on UNFIXED code for studio-only sessions (the avatar binds and stays bound), then write property-based tests capturing: bound canvas identity stays the mounted canvas; avatar/fit change still triggers destroy + recreate; tracking callbacks still fire per frame.

**Test Cases**:
1. **Studio-Only Preservation**: no mode switch ⇒ `createAvatarView` called once with the mounted studio canvas, view never destroyed.
2. **Avatar/Fit Change Preservation**: changing `avatarFile` or `fit` destroys the old view and creates a new one on the same canvas (unchanged from today).
3. **Stream Page Preservation**: `stream.ts` mounting logic untouched (unit-level: it still calls `createAvatarView` with `#avatar` canvas and `/avatar.mavatar` source).

### Unit Tests

- `avatar-view.ts`: rejects/fails fast when the canvas detaches mid-load (isConnected guard, change 4).
- App harness: effect re-runs when canvas state changes; does not re-run when only prefs (non-fit) change.

### Property-Based Tests

- Generate random mode sequences (studio/overlay, length 0–6) plus random initial mode; assert `mountedCanvas === boundCanvas` at the end of every sequence and `dataset.state === 'ready'` on the mounted canvas.
- Generate random in-mode interactions (expression, lighting, scale, camera toggles) with no mode change; assert `createAvatarView` call count and bound canvas never change (preservation).
- Generate avatar-file / fit change sequences; assert view destroy + recreate on the same mounted canvas.

### Integration Tests

- Launch Electron (or use the existing CDP debug approach): load app in studio, assert avatar pixels non-blank; switch to overlay; assert overlay canvas drawing buffer non-blank; switch back; assert again.
- Startup with persisted `mode: 'overlay'` config; assert the overlay window's canvas is non-blank.
- Open `http://127.0.0.1:17845/stream.html` in a plain browser; assert the stream avatar still renders from `/avatar.mavatar`.
