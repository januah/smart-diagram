/**
 * FR-14 guided playback — pure scene-player state machine.
 *
 * The player owns *no* timing side effects: it reduces (state, action) → state
 * and exposes the wall-clock duration of the current scene. The React layer
 * (PlaybackBar + a rAF/timeout driver in EditorPage) is responsible for
 * actually advancing time. Keeping the transition logic pure means it is fully
 * unit-testable without a browser and the same rules drive both autoplay and
 * manual stepping.
 *
 * Reduced motion (AC-07): when enabled, the player never animates — focus
 * jumps are instantaneous and edge highlights are static. The `reducedMotion`
 * flag is part of the state so the canvas and the driver can read it.
 */

import type { DocumentScene } from "@smart-diagram/shared";

/** Playback speeds offered by the UI (multipliers on scene duration). */
export const PLAYBACK_SPEEDS = [0.5, 1, 2] as const;
export type PlaybackSpeed = (typeof PLAYBACK_SPEEDS)[number];

/** Default per-scene display time when a scene omits `duration` (ms). */
export const DEFAULT_SCENE_DURATION_MS = 3000;
/** Clamp for a scene's explicit duration so a malformed value cannot stall playback. */
export const MIN_SCENE_DURATION_MS = 250;
export const MAX_SCENE_DURATION_MS = 60_000;

export interface PlaybackState {
  /** Index of the scene currently shown, or -1 when stopped/idle. */
  index: number;
  /** Whether autoplay is advancing through scenes. */
  playing: boolean;
  /** Speed multiplier applied to scene durations. */
  speed: PlaybackSpeed;
  /** User asked to honour prefers-reduced-motion (instant focus, no animation). */
  reducedMotion: boolean;
}

export type PlaybackAction =
  | { type: "play" }
  | { type: "pause" }
  | { type: "stepForward" }
  | { type: "stepBack" }
  | { type: "restart" }
  | { type: "stop" }
  | { type: "setSpeed"; speed: PlaybackSpeed }
  | { type: "setReducedMotion"; reducedMotion: boolean }
  | { type: "jumpTo"; index: number };

export const IDLE_STATE: PlaybackState = {
  index: -1,
  playing: false,
  speed: 1,
  reducedMotion: false,
};

function clampIndex(index: number, length: number): number {
  if (length === 0) return -1;
  return Math.min(length - 1, Math.max(0, index));
}

/**
 * Resolve a scene's effective display duration in milliseconds, scaled by the
 * current speed. Reduced motion does not shorten the dwell time — it only
 * removes animation — so pacing stays consistent for accessibility.
 */
export function sceneDurationMs(scene: DocumentScene | undefined, speed: PlaybackSpeed): number {
  if (!scene) return 0;
  const raw = typeof scene.duration === "number" && Number.isFinite(scene.duration) ? scene.duration : DEFAULT_SCENE_DURATION_MS;
  const clamped = Math.min(MAX_SCENE_DURATION_MS, Math.max(MIN_SCENE_DURATION_MS, raw));
  return clamped / speed;
}

/**
 * Pure transition. Autoplay only advances when there is more than one scene and
 * the current scene is not already the last one; reaching the end pauses (does
 * not loop), so "restart" is the explicit way to replay.
 */
export function playbackReducer(state: PlaybackState, action: PlaybackAction, sceneCount: number): PlaybackState {
  switch (action.type) {
    case "play": {
      if (sceneCount === 0) return state;
      // Play from the start when idle; otherwise resume in place.
      const index = state.index < 0 ? 0 : state.index;
      return { ...state, index, playing: true };
    }
    case "pause":
      return { ...state, playing: false };
    case "stop":
      return { ...IDLE_STATE, speed: state.speed, reducedMotion: state.reducedMotion };
    case "restart": {
      if (sceneCount === 0) return state;
      return { ...state, index: 0, playing: true };
    }
    case "stepForward": {
      if (sceneCount === 0) return state;
      const index = state.index < 0 ? 0 : Math.min(sceneCount - 1, state.index + 1);
      return { ...state, index, playing: false };
    }
    case "stepBack": {
      if (sceneCount === 0) return state;
      const index = state.index < 0 ? 0 : Math.max(0, state.index - 1);
      return { ...state, index, playing: false };
    }
    case "setSpeed":
      return { ...state, speed: action.speed };
    case "setReducedMotion":
      return { ...state, reducedMotion: action.reducedMotion };
    case "jumpTo": {
      if (sceneCount === 0) return state;
      return { ...state, index: clampIndex(action.index, sceneCount), playing: false };
    }
    default:
      return state;
  }
}

/** Convenience: is there anything to play? */
export function hasScenes(sceneCount: number): boolean {
  return sceneCount > 0;
}
