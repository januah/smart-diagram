import { describe, expect, it } from "vitest";
import {
  DEFAULT_SCENE_DURATION_MS,
  IDLE_STATE,
  MAX_SCENE_DURATION_MS,
  MIN_SCENE_DURATION_MS,
  type PlaybackState,
  playbackReducer,
  sceneDurationMs,
} from "../../apps/web/src/store/playback.js";
import type { DocumentScene } from "@smart-diagram/shared";

describe("playbackReducer", () => {
  it("starts idle", () => {
    expect(IDLE_STATE.index).toBe(-1);
    expect(IDLE_STATE.playing).toBe(false);
  });

  it("play begins at the first scene when idle", () => {
    const next = playbackReducer(IDLE_STATE, { type: "play" }, 3);
    expect(next.index).toBe(0);
    expect(next.playing).toBe(true);
  });

  it("play resumes in place when already positioned", () => {
    const positioned: PlaybackState = { ...IDLE_STATE, index: 2 };
    const next = playbackReducer(positioned, { type: "play" }, 3);
    expect(next.index).toBe(2);
    expect(next.playing).toBe(true);
  });

  it("pause stops autoplay but keeps the index", () => {
    const playing: PlaybackState = { ...IDLE_STATE, index: 1, playing: true };
    const next = playbackReducer(playing, { type: "pause" }, 3);
    expect(next.playing).toBe(false);
    expect(next.index).toBe(1);
  });

  it("stepForward advances and pauses", () => {
    let s = playbackReducer(IDLE_STATE, { type: "stepForward" }, 3);
    expect(s.index).toBe(0);
    s = playbackReducer(s, { type: "stepForward" }, 3);
    expect(s.index).toBe(1);
    expect(s.playing).toBe(false);
  });

  it("stepForward clamps at the last scene", () => {
    let s: PlaybackState = { ...IDLE_STATE, index: 2 };
    s = playbackReducer(s, { type: "stepForward" }, 3);
    expect(s.index).toBe(2);
  });

  it("stepBack moves back and clamps at the first scene", () => {
    let s: PlaybackState = { ...IDLE_STATE, index: 1 };
    s = playbackReducer(s, { type: "stepBack" }, 3);
    expect(s.index).toBe(0);
    s = playbackReducer(s, { type: "stepBack" }, 3);
    expect(s.index).toBe(0);
  });

  it("restart jumps to the first scene and plays", () => {
    const positioned: PlaybackState = { ...IDLE_STATE, index: 2, playing: false };
    const next = playbackReducer(positioned, { type: "restart" }, 3);
    expect(next.index).toBe(0);
    expect(next.playing).toBe(true);
  });

  it("stop resets to idle but preserves speed and reducedMotion", () => {
    const active: PlaybackState = { index: 1, playing: true, speed: 2, reducedMotion: true };
    const next = playbackReducer(active, { type: "stop" }, 3);
    expect(next.index).toBe(-1);
    expect(next.playing).toBe(false);
    expect(next.speed).toBe(2);
    expect(next.reducedMotion).toBe(true);
  });

  it("setSpeed and setReducedMotion update flags", () => {
    let s = playbackReducer(IDLE_STATE, { type: "setSpeed", speed: 0.5 }, 3);
    expect(s.speed).toBe(0.5);
    s = playbackReducer(s, { type: "setReducedMotion", reducedMotion: true }, 3);
    expect(s.reducedMotion).toBe(true);
  });

  it("jumpTo clamps out-of-range indices", () => {
    const next = playbackReducer(IDLE_STATE, { type: "jumpTo", index: 99 }, 3);
    expect(next.index).toBe(2);
    const neg = playbackReducer(IDLE_STATE, { type: "jumpTo", index: -5 }, 3);
    expect(neg.index).toBe(0);
  });

  it("is a no-op when there are no scenes", () => {
    expect(playbackReducer(IDLE_STATE, { type: "play" }, 0).index).toBe(-1);
    expect(playbackReducer(IDLE_STATE, { type: "stepForward" }, 0).index).toBe(-1);
    expect(playbackReducer(IDLE_STATE, { type: "restart" }, 0).index).toBe(-1);
  });
});

describe("sceneDurationMs", () => {
  it("returns 0 for a missing scene", () => {
    expect(sceneDurationMs(undefined, 1)).toBe(0);
  });

  it("uses the scene duration scaled by speed", () => {
    const scene: DocumentScene = { id: "s", caption: "c", duration: 2000 };
    expect(sceneDurationMs(scene, 1)).toBe(2000);
    expect(sceneDurationMs(scene, 2)).toBe(1000);
    expect(sceneDurationMs(scene, 0.5)).toBe(4000);
  });

  it("falls back to the default when duration is absent", () => {
    const scene: DocumentScene = { id: "s", caption: "c" };
    expect(sceneDurationMs(scene, 1)).toBe(DEFAULT_SCENE_DURATION_MS);
  });

  it("clamps extreme durations", () => {
    expect(sceneDurationMs({ id: "s", caption: "c", duration: 1 }, 1)).toBe(MIN_SCENE_DURATION_MS);
    expect(sceneDurationMs({ id: "s", caption: "c", duration: 10_000_000 }, 1)).toBe(MAX_SCENE_DURATION_MS);
  });
});
