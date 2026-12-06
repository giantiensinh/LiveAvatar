# Implementation Plan

- [x] 1. Write bug condition exploration test
  - **Property 1: Bug Condition** - Avatar bound to the mounted canvas
  - **CRITICAL**: This test MUST FAIL on unfixed code - failure confirms the bug exists
  - **DO NOT attempt to fix the test or the code when it fails**
  - **NOTE**: This test encodes the expected behavior - it will validate the fix when it passes after implementation
  - **GOAL**: Surface counterexamples that demonstrate the bug exists
  - **Scoped PBT Approach**: Scope the property to the concrete failing cases: mode switch studio→overlay, overlay→studio, and startup with persisted mode `overlay` (deterministic reproduction)
  - Set up a minimal test harness first: vitest + jsdom (or happy-dom), React Testing Library, with `window.desktopAPI` fully mocked (getState/setMode/onStateChange/...) and `mesh-avatar` mocked via `vi.mock` so `createAvatarView`-equivalent loading resolves immediately and records the canvas element it receives
  - isBugCondition: `mountedCanvas !== boundCanvas` where `boundCanvas` is the element passed to the avatar loader and `mountedCanvas` is `document.querySelector('canvas.avatar-canvas')` after the mode change (from Bug Condition in design)
  - Test 1 (switch): mount in studio, trigger `setMode('overlay')`, then assert `mountedCanvas === boundCanvas` and mounted canvas reaches `dataset.state = 'ready'` (Expected Behavior Properties from design)
  - Test 2 (startup): `getState()` resolves with `mode: 'overlay'` after first paint; assert bound canvas is the overlay canvas
  - Test 3 (switch back): studio → overlay → studio; assert studio canvas is the bound canvas
  - Run tests on UNFIXED code (`vitest --run`)
  - **EXPECTED OUTCOME**: Tests FAIL (this is correct - it proves the bug exists; bound canvas is the detached studio element, mounted canvas is blank 300x150)
  - Document counterexamples found (e.g., "after setMode('overlay'), createAvatarView was called with studio canvas while DOM contains overlay canvas")
  - Mark task complete when tests are written, run, and failure is documented
  - _Requirements: 1.1, 1.2, 1.3, 1.4_

- [x] 2. Write preservation property tests (BEFORE implementing fix)
  - **Property 2: Preservation** - Non-rebinding behavior unchanged
  - **IMPORTANT**: Follow observation-first methodology
  - Observe on UNFIXED code (studio-only session): `createAvatarView` is called exactly once with the mounted studio canvas; view never destroyed while `avatarFile`/`fit` unchanged; changing `avatarFile` or `fit` destroys the old view and creates a new one on the same canvas; `stream.ts` mounts with `#avatar` canvas and `/avatar.mavatar` source
  - Write property-based tests (fast-check or vitest's built-in generators) capturing: for random in-mode interactions (expression, lighting, scale, camera/mic toggles, language) with NO mode change, the bound canvas identity and `createAvatarView` call count never change (from Preservation Requirements in design)
  - Write a `stream.ts` mounting unit test: still calls the avatar loader with the `#avatar` canvas and `/avatar.mavatar` URL (regression guard for the OBS path)
  - Verify tests pass on UNFIXED code
  - **EXPECTED OUTCOME**: Tests PASS (this confirms baseline behavior to preserve)
  - Mark task complete when tests are written, run, and passing on unfixed code
  - _Requirements: 3.1, 3.2, 3.3, 3.4_

- [x] 3. Fix avatar not displaying (re-bind avatar view to the mounted canvas)

  - [x] 3.1 Implement the fix
    - In `src/App.tsx`: add `const [avatarCanvas, setAvatarCanvas] = useState<HTMLCanvasElement | null>(null)` and attach `ref={setAvatarCanvas}` to BOTH `<canvas>` elements (studio branch and overlay branch)
    - Change the avatar-loading effect dependency array from `[avatarFile, prefs.fit]` to `[avatarCanvas, avatarFile, prefs.fit]`; update its guard (`if (!avatarFile || !avatarCanvas)`) so the view is created on the newly mounted canvas and the existing cleanup (`cancelled`, clock worker terminate, `view.destroy()`) runs on canvas swap
    - Keep `videoRef` and all other refs/behavior untouched
    - In `src/live/avatar-view.ts`: after `loadMeshAvatar` resolves, check `canvas.isConnected`; if the canvas detached during the async load, throw so the caller's cancelled path destroys it (prevents drawing into a detached canvas, defect 1.4)
    - Do NOT modify `stream.ts`, `stream.html`, `media.ts`, `tracking*.ts`, `electron/*`, `vite.config.ts`
    - _Bug_Condition: isBugCondition(S) where S.mountedCanvas !== S.boundCanvas (canvas identity changes on mode switch)_
    - _Expected_Behavior: expectedBehavior(result) — mountedCanvas === boundCanvas AND mountedCanvas.dataset.state = 'ready'_
    - _Preservation: Preservation Requirements from design — studio-only binding, avatar/fit reload, tracking pipeline, OBS stream page unchanged_
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 2.1, 2.2, 2.3, 2.4, 3.1, 3.2, 3.3, 3.4_

  - [x] 3.2 Verify bug condition exploration test now passes
    - **Property 1: Expected Behavior** - Avatar bound to the mounted canvas
    - **IMPORTANT**: Re-run the SAME tests from task 1 - do NOT write a new test
    - The tests from task 1 encode the expected behavior
    - When these tests pass, it confirms the expected behavior is satisfied
    - Run `vitest --run`
    - **EXPECTED OUTCOME**: Tests PASS (confirms bug is fixed: view re-created on the overlay/studio canvas after every mode change and at startup in overlay mode)
    - _Requirements: 2.1, 2.2, 2.3, 2.4_

  - [x] 3.3 Verify preservation tests still pass
    - **Property 2: Preservation** - Non-rebinding behavior unchanged
    - **IMPORTANT**: Re-run the SAME tests from task 2 - do NOT write new tests
    - Run `vitest --run` for the full suite
    - **EXPECTED OUTCOME**: Tests PASS (confirms no regressions: studio-only binding, avatar/fit reload, stream page mounting, in-mode interactions)
    - Confirm all tests still pass after fix (no regressions)

- [x] 4. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.
  - Manual smoke check (optional but recommended, mirrors the CDP investigation): run `npm start`, confirm the avatar renders in studio, press "Thu về góc màn hình" (Ctrl+Shift+M) and confirm the avatar is still visible in the overlay, switch back to studio and confirm it renders again; restart with the mode persisted as overlay and confirm the avatar appears on startup.
