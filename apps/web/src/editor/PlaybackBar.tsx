/**
 * FR-14 guided playback bar.
 *
 * Owns the player state machine (store/playback.ts) and the wall-clock driver
 * that advances autoplay. Pure presentation + timing: all scene *content*
 * (focus/highlight/linked diagram) is interpreted by the canvas via the
 * `playback` prop and by EditorPage via `onNavigate`.
 *
 * Reduced motion (AC-07): initialised from the OS `prefers-reduced-motion`
 * setting and user-toggleable; when on, the canvas snaps the viewport instead
 * of animating and the edge dash-flow animation is disabled (index.css).
 */
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { DocumentScene } from '@smart-diagram/shared';
import {
  IDLE_STATE,
  PLAYBACK_SPEEDS,
  type PlaybackAction,
  type PlaybackSpeed,
  type PlaybackState,
  playbackReducer,
  sceneDurationMs,
} from '../store/playback.js';

// Re-exported for tests/consumers that need the shared speed list.
export { PLAYBACK_SPEEDS };

export interface PlaybackBarProps {
  scenes: DocumentScene[];
  /** Called when the current scene changes, so the canvas can focus/highlight. */
  onSceneChange?: (scene: DocumentScene | null, index: number) => void;
  /** Called when a scene carries a linkedDiagramId and the user activates it. */
  onNavigate?: (linkedDiagramId: string) => void;
  /** Reports the effective reduced-motion flag (OS preference OR user toggle)
   *  so the canvas can snap viewport moves instead of animating them. */
  onReducedMotionChange?: (reducedMotion: boolean) => void;
}

function usePrefersReducedMotion(): boolean {
  const [prefers, setPrefers] = useState(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e: MediaQueryListEvent) => setPrefers(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return prefers;
}

export function PlaybackBar({ scenes, onSceneChange, onNavigate, onReducedMotionChange }: PlaybackBarProps) {
  // useReducer needs a 2-arg reducer; bind the scene count into a closure.
  const reducer = useCallback(
    (state: PlaybackState, action: PlaybackAction) => playbackReducer(state, action, scenes.length),
    [scenes.length],
  );
  const [state, dispatch] = useReducer(reducer, IDLE_STATE);
  const prefersReduced = usePrefersReducedMotion();
  const [userReduced, setUserReduced] = useState(false);
  const reducedMotion = prefersReduced || userReduced;

  // Surface the effective reduced-motion flag to the parent (canvas focus).
  const reportedReduced = useRef<boolean | null>(null);
  useEffect(() => {
    if (reportedReduced.current === reducedMotion) return;
    reportedReduced.current = reducedMotion;
    onReducedMotionChange?.(reducedMotion);
  }, [reducedMotion, onReducedMotionChange]);

  const sceneCount = scenes.length;
  const activeScene: DocumentScene | null = state.index >= 0 && state.index < sceneCount ? scenes[state.index] : null;

  // Report every scene change to the parent (canvas focus/highlight, caption).
  const lastReported = useRef<number>(-2);
  useEffect(() => {
    if (state.index === lastReported.current) return;
    lastReported.current = state.index;
    onSceneChange?.(activeScene, state.index);
  }, [state.index, activeScene, onSceneChange]);

  // Autoplay driver: schedule the next scene after the current one's duration.
  // Pausing, stepping or reaching the end cancels the pending timer.
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (!state.playing || sceneCount === 0) return;
    if (state.index >= sceneCount - 1) {
      // Reached the last scene: stop autoplay (restart is the explicit replay).
      dispatch({ type: 'pause' });
      return;
    }
    const dwell = sceneDurationMs(scenes[state.index], state.speed);
    timerRef.current = setTimeout(() => {
      dispatch({ type: 'stepForward' });
    }, dwell);
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [state.playing, state.index, state.speed, sceneCount, scenes]);

  const setSpeed = useCallback((speed: PlaybackSpeed) => dispatch({ type: 'setSpeed', speed }), []);

  const progress = useMemo(() => {
    if (sceneCount === 0) return '';
    return `${Math.max(0, state.index) + 1} / ${sceneCount}`;
  }, [state.index, sceneCount]);

  if (sceneCount === 0) return null;

  const btn =
    'px-2.5 py-1 rounded-full border border-slate-200/80 bg-white/80 text-xs text-slate-700 hover:bg-white disabled:opacity-40 disabled:cursor-not-allowed transition-colors';

  return (
    <div
      className="lg-pill rounded-2xl flex flex-wrap items-center gap-2 px-3 py-1.5"
      data-testid="playback-bar"
    >
      <button type="button" className={btn} onClick={() => dispatch({ type: 'restart' })} title="Restart playback" aria-label="Restart playback">
        ⏮
      </button>
      <button
        type="button"
        className={btn}
        onClick={() => dispatch({ type: 'stepBack' })}
        disabled={state.index <= 0}
        title="Previous scene"
        aria-label="Previous scene"
      >
        ⏮|
      </button>
      <button
        type="button"
        className={`${btn} font-semibold`}
        onClick={() => dispatch({ type: state.playing ? 'pause' : 'play' })}
        title={state.playing ? 'Pause' : 'Play'}
        aria-label={state.playing ? 'Pause playback' : 'Play playback'}
      >
        {state.playing ? '⏸ Pause' : '▶ Play'}
      </button>
      <button
        type="button"
        className={btn}
        onClick={() => dispatch({ type: 'stepForward' })}
        disabled={state.index >= sceneCount - 1}
        title="Next scene"
        aria-label="Next scene"
      >
        |⏭
      </button>
      <button type="button" className={btn} onClick={() => dispatch({ type: 'stop' })} title="Stop playback" aria-label="Stop playback">
        ⏹
      </button>

      <span className="text-xs text-slate-500 tabular-nums" data-testid="playback-progress">
        {progress}
      </span>

      <div className="lg-progress-bar w-20 hidden sm:block" aria-hidden="true">
        <div
          className="lg-progress-fill"
          style={{ width: `${sceneCount > 0 ? Math.round(((Math.max(0, state.index) + 1) / sceneCount) * 100) : 0}%` }}
        />
      </div>

      <div className="flex items-center gap-1" role="group" aria-label="Playback speed">
        {PLAYBACK_SPEEDS.map((s) => (
          <button
            key={s}
            type="button"
            className={`${btn} ${state.speed === s ? 'bg-blue-50 border-blue-300 text-blue-700' : ''}`}
            onClick={() => setSpeed(s)}
            aria-pressed={state.speed === s}
            title={`${s}× speed`}
          >
            {s}×
          </button>
        ))}
      </div>

      <label className="flex items-center gap-1 text-xs text-slate-500 select-none" title="Reduced motion: instant focus jumps, no animated edge flow">
        <input
          type="checkbox"
          checked={userReduced}
          onChange={(e) => {
            setUserReduced(e.target.checked);
            dispatch({ type: 'setReducedMotion', reducedMotion: e.target.checked });
          }}
        />
        Reduced motion
      </label>

      <div className="flex-1 min-w-[12rem] text-xs text-slate-700 break-words" data-testid="playback-caption" title={activeScene?.caption ?? ''}>
        {activeScene ? activeScene.caption : 'Press play to start the guided tour.'}
      </div>

      {activeScene?.linkedDiagramId && (
        <button
          type="button"
          className="px-2.5 py-1 rounded-md bg-blue-600 text-white text-xs hover:bg-blue-700"
          onClick={() => onNavigate?.(activeScene.linkedDiagramId!)}
          title={`Open the linked diagram (${activeScene.linkedDiagramId})`}
        >
          ↳ Open linked diagram
        </button>
      )}
    </div>
  );
}
