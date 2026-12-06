# Bugfix Requirements Document

## Introduction

LiveAvatar (Electron + Vite + React) fails to display the avatar (yuki.mavatar) on screen. Runtime investigation (CDP inspection of the running app) shows the avatar loads and renders correctly while the app stays in its initial window mode, but the canvas goes permanently blank after any window-mode transition (studio ↔ overlay) and also on startup when the persisted mode is `overlay`. The defect is in how the renderer binds the WebGL avatar view to a canvas element that React replaces on mode switch.

## Requirements

### Requirement 1: Avatar must render on the currently mounted canvas after any window-mode change

**User Story:** As a LiveAvatar user, I want my avatar to remain visible whenever I switch between studio and overlay mode (or start the app in overlay mode), so that the live avatar is always displayed on my screen.

#### Scenario 1: Switch from studio to overlay (Bug Condition)

- **WHEN** the window mode switches from studio to overlay
- **THEN** the system renders a new canvas element that has no WebGL avatar bound to it, so the avatar is not displayed in the overlay window (defect 1.1)
- **Expected:** the system SHALL re-bind (or re-create) the avatar view onto the canvas element that is currently mounted in the overlay render, so the avatar is displayed (2.1)

#### Scenario 2: Switch from overlay back to studio (Bug Condition)

- **WHEN** the window mode switches from overlay back to studio
- **THEN** the system mounts a blank replacement canvas, so the avatar remains not displayed even in studio mode (defect 1.2)
- **Expected:** the system SHALL re-bind the avatar view onto the studio canvas so the avatar is displayed again (2.2)

#### Scenario 3: Startup with persisted overlay mode (Bug Condition)

- **WHEN** the app starts with persisted mode `overlay`
- **THEN** the system binds the avatar view to the transient studio canvas rendered before `getState()` resolves, so the overlay window shows no avatar from startup (defect 1.3)
- **Expected:** the system SHALL display the avatar on the overlay canvas that remains mounted in overlay mode (2.3)

#### Scenario 4: Detached canvas keeps rendering (Bug Condition)

- **WHEN** the avatar view is bound to a canvas that is no longer in the DOM
- **THEN** the system continues advancing/drawing the avatar on the detached canvas, wasting CPU and GPU while nothing is visible on screen (defect 1.4)
- **Expected:** the system SHALL ensure the active avatar view is bound to the element currently in the DOM and destroy/clean up any view bound to a detached element (2.4)

### Requirement 2: Existing avatar, tracking, and streaming behavior must be preserved

**User Story:** As a LiveAvatar user, I want all currently working features (studio rendering, tracking, expressions, OBS streaming) to keep working after the fix, so nothing regresses.

#### Scenario 5: Studio-only session

- **WHEN** the app stays in studio mode for the whole session (no mode switch)
- **THEN** the system SHALL CONTINUE TO load yuki.mavatar and render the avatar exactly as it does today (3.1)

#### Scenario 6: Tracking and expression pipeline

- **WHEN** the user uses camera, microphone, expressions, lighting presets, or keyboard shortcuts
- **THEN** the system SHALL CONTINUE TO operate the tracking and expression pipeline unchanged (3.2)

#### Scenario 7: OBS stream page

- **WHEN** the OBS stream page (`stream.html`) is opened in a browser source
- **THEN** the system SHALL CONTINUE TO render the avatar from `/avatar.mavatar` and SSE events, unaffected by this fix (3.3)

#### Scenario 8: Avatar change / drag-and-drop

- **WHEN** the user changes avatar, fit mode, or drags a new .mavatar file in
- **THEN** the system SHALL CONTINUE TO (re)load the avatar and display it on the mounted canvas (3.4)

## Bug Analysis

### Current Behavior (Defect)

When the window mode changes, React unmounts the canvas belonging to the previous mode and mounts a fresh canvas element, but the avatar-loading effect in `App.tsx` (dependencies: `[avatarFile, prefs.fit]`) never re-runs, so `createAvatarView` stays bound to the unmounted canvas. The newly mounted canvas is a blank default 300x150 element with no WebGL content, and the avatar is invisible from that point on.

1.1 WHEN the window mode switches from studio to overlay THEN the system renders a new canvas element that has no WebGL avatar bound to it, so the avatar is not displayed in the overlay window.
1.2 WHEN the window mode switches from overlay back to studio THEN the system again mounts a blank replacement canvas, so the avatar remains not displayed even in studio mode.
1.3 WHEN the app starts with persisted mode `overlay` THEN the system binds the avatar view to the transient studio canvas rendered before `getState()` resolves, so the overlay window shows no avatar from startup.
1.4 WHEN the avatar view is bound to a canvas that is no longer in the DOM THEN the system continues advancing/drawing the avatar on the detached canvas, wasting CPU and GPU while nothing is visible on screen.

### Expected Behavior (Correct)

2.1 WHEN the window mode switches to overlay THEN the system SHALL re-bind (or re-create) the avatar view onto the canvas element that is currently mounted in the overlay render, so the avatar is displayed.
2.2 WHEN the window mode switches back to studio THEN the system SHALL re-bind the avatar view onto the studio canvas so the avatar is displayed again.
2.3 WHEN the app starts with persisted mode `overlay` THEN the system SHALL display the avatar on the overlay canvas that remains mounted in overlay mode.
2.4 WHEN the canvas element currently in the DOM changes identity THEN the system SHALL ensure the active avatar view is bound to that element (and destroy/clean up any view bound to a detached element).

### Unchanged Behavior (Regression Prevention)

3.1 WHEN the app stays in studio mode for the whole session (no mode switch) THEN the system SHALL CONTINUE TO load yuki.mavatar and render the avatar exactly as it does today.
3.2 WHEN the user uses camera, microphone, expressions, lighting presets, or keyboard shortcuts THEN the system SHALL CONTINUE TO operate the tracking and expression pipeline unchanged.
3.3 WHEN the OBS stream page (`stream.html`) is opened in a browser source THEN the system SHALL CONTINUE TO render the avatar from `/avatar.mavatar` and SSE events, unaffected by this fix.
3.4 WHEN the user changes avatar, fit mode, or drags a new .mavatar file in THEN the system SHALL CONTINUE TO (re)load the avatar and display it on the mounted canvas.
