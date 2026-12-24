import { useEffect, useMemo, useRef, useState } from 'react';
import type { MagneticKeySettings } from '@shared/types/keyboard-settings';
import type { LiveDevice } from '@shared/types/live';
import { KB_TRAVEL_RANGE, TRAVEL_POLL_MIN_MS } from '@shared/keyboard-travel';
import { Panel } from '../../components/common';
import { KeyboardMap } from '../../components/KeyboardMap';
import { sd } from '../../state/bridge';
import { useT } from '../../state/i18n';
import { useDeviceTabOnScreen, usePageHidden } from '../common';
import { bySlot } from '../../keyLayout';
import { judgeKey, nextEdge, rtInitial, type RtState } from './rapidTrigger';
import { useKeysUnderTest } from './keysUnderTest';
import { curveThrough, downRuns, pathOf } from './travelCurve';
import { TOTAL_MM } from './switchGeometry';

/** Rolling window the graph shows, in milliseconds. */
const WINDOW_MS = 5_000;
/**
 * How often the main process is asked for a travel page while testing — the
 * fastest the board can answer.
 *
 * This asked for 40 ms and got 150: `startTravel` clamps with
 * `Math.max(TRAVEL_POLL_MS, …)`, because one sample is a four-chunk paged
 * magnetism read paced by the driver's 30 ms settle and costs ~130 ms on the
 * wire however often it is asked for. Asking for the real floor by name is
 * both honest and what `DeviceManager.travelRate` needs to hear: the SLOWEST
 * open request wins, so a view that wants the maximum has to not ask for less.
 */
const TEST_POLL_MS = TRAVEL_POLL_MIN_MS;
/** Samples kept per key — the window at a pushing board's ~60 Hz, plus jitter headroom. */
const MAX_SAMPLES = 400;
/** Below this, a key counts as at rest (matches the driver's own noise floor). */
const REST_MM = 0.05;

interface Sample {
  t: number;
  mm: number;
  down: boolean;
  /** The depth at which this key changes over next (`nextEdge`): where the
   *  graph's line turns thick or thin between this sample and the next. */
  edge: number;
}

/**
 * "What is the keyboard actually doing right now" — the two questions the
 * per-key settings raise and nothing in the app could answer.
 *
 * 1. **Which keys are actuated**, right now, together. Whether a setting has
 *    made a key trigger too easily, or made one press register as two keys, is
 *    not something a number in a slider can tell you.
 * 2. **Travel over time**, per key, against that key's own threshold — which is
 *    where rapid trigger stops being an abstraction, since its thresholds chase
 *    the key rather than sitting at a fixed depth (see rapidTrigger.ts).
 *
 * The board pushes each key's travel while it moves, and is read by page
 * until it does (docs/protocol/keyboard-compx.md); the vendor's own tool warns
 * that enabling the report costs key response. So it is armed while this view
 * is on screen and no longer — the board panel's info tip says as much, and
 * the button on the graph's heading can stop it without leaving the page.
 */
export function ActuationTestSection({
  device,
  settings,
}: {
  device: LiveDevice;
  /** Per-key settings by slot — the thresholds each key is judged against. */
  settings: Map<number, MagneticKeySettings>;
}) {
  const t = useT();
  const layout = device.ui.keyMatrix?.layout;
  /**
   * On as soon as the view is.
   *
   * Opening a view called Test is the request — there was nothing else this
   * screen could be for, and asking for a second click before it showed
   * anything just meant the first thing everyone saw was an empty graph. The
   * button stays, because the poll does cost key response (the vendor's own
   * tool says so) and that is worth being able to switch off without leaving
   * the page. Stopping the stream when this unmounts already happens below.
   */
  const [running, setRunning] = useState(true);
  /** Nobody can see it otherwise: minimised, or behind another tab. */
  const onScreen = useDeviceTabOnScreen(device.id);
  const pageHidden = usePageHidden();
  const watching = running && onScreen && !pageHidden;
  useKeysUnderTest(running && onScreen ? 'all' : null, () => setRunning(false));
  /** The keyboard has no travel stream at all: Start can never work. */
  const [unsupported, setUnsupported] = useState(false);
  /**
   * Why a test that was running stopped by itself: the board refused to start
   * the stream, or stopped answering mid-way. Unlike `unsupported`, Start is
   * worth another press, so it stays live. Before the main process passed the
   * board's answer on, both looked like a test running with no key pressed.
   */
  const [stopNote, setStopNote] = useState<'startFailed' | 'lost' | null>(null);
  const [depth, setDepth] = useState<Record<number, number>>({});
  const [down, setDown] = useState<Set<number>>(new Set());
  /**
   * Per-slot ring of recent samples, and the rapid-trigger model per slot.
   *
   * Refs, not state: at 25 Hz across a dozen keys, storing every sample in
   * state would re-render the whole tab per sample. One counter below drives
   * the redraw instead, so the cost is one render per frame however many keys
   * are moving.
   */
  const history = useRef(new Map<number, Sample[]>());
  const rtStates = useRef(new Map<number, RtState>());
  const [, forceDraw] = useState(0);
  /** Achieved sample rate, smoothed. Shown because the requested rate is a
   *  floor the board is free to miss, and a graph that is quietly running at
   *  half speed looks exactly like one that is not. */
  const lastSampleAt = useRef(0);
  const [hz, setHz] = useState(0);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  /** slot -> layout key. Also the filter for incoming samples: only a slot
   *  the board draws is a key, so nothing else can reach the pill, the graph
   *  or its legend — not even as a bare slot number (the driver already drops
   *  the off-layout slots; this keeps the view honest against any that
   *  don't). */
  const keyBySlot = useMemo(() => bySlot(layout), [layout]);
  const keyBySlotRef = useRef(keyBySlot);
  keyBySlotRef.current = keyBySlot;

  useEffect(() => {
    if (!watching) return;
    let stopped = false;
    void sd.startTravelStream(device.id, TEST_POLL_MS).then((r) => {
      if (stopped || r.ok) return;
      if (r.unsupported) setUnsupported(true);
      else setStopNote('startFailed');
      setRunning(false);
    });
    const off = sd.on('device:travel', (p) => {
      if (stopped || p.id !== device.id) return;
      if (p.ended) {
        setStopNote('lost');
        setRunning(false);
        return;
      }
      if (!p.keys || p.complete === false) return;
      const now = Date.now();
      const before = lastSampleAt.current;
      if (before) {
        const dt = now - before;
        if (dt > 0) setHz((prev) => (prev ? prev * 0.8 + (1000 / dt) * 0.2 : 1000 / dt));
      }
      lastSampleAt.current = now;
      const seen = new Map(
        p.keys.filter((k) => keyBySlotRef.current.has(k.slot)).map((k) => [k.slot, k.mm]),
      );
      const nextDown = new Set<number>();
      const nextDepth: Record<number, number> = {};

      // Every slot the history knows about is advanced, not only the ones in
      // this sample: a key absent from a sample is at REST, and skipping it
      // would leave its model holding the last press forever (the same trap
      // MagneticSection's own RT effect documents).
      const slots = new Set<number>([...seen.keys(), ...history.current.keys()]);
      for (const slot of slots) {
        const mm = seen.get(slot) ?? 0;
        const s = settingsRef.current.get(slot);
        // Judged as the board judges it (`judgeKey`): rapid trigger, or a
        // threshold with hysteresis — a release deeper than the actuation
        // point (the R85 HE's 2.8 mm default) letting go at the actuation.
        const judged = s ?? { actuationMm: KB_TRAVEL_RANGE.travel.default };
        const state = judgeKey(
          rtStates.current.get(slot) ?? rtInitial(),
          mm,
          judged,
          KB_TRAVEL_RANGE.rt.default,
        );
        rtStates.current.set(slot, state);
        if (state.down) nextDown.add(slot);
        nextDepth[slot] = mm;

        // A key missing from the last sample was at rest then: a new line
        // starts from the top at that sample's time, not in mid-air at the
        // first depth seen — which also gives its first press a crossing to
        // start from.
        const ring =
          history.current.get(slot) ??
          (before && mm > REST_MM
            ? [
                {
                  t: before,
                  mm: 0,
                  down: false,
                  edge: nextEdge(rtInitial(), judged, KB_TRAVEL_RANGE.rt.default),
                },
              ]
            : []);
        ring.push({
          t: now,
          mm,
          down: state.down,
          edge: nextEdge(state, judged, KB_TRAVEL_RANGE.rt.default),
        });
        while (ring.length > MAX_SAMPLES || (ring[0] && now - ring[0].t > WINDOW_MS)) ring.shift();
        // Forget a key that has been at rest for the whole window, so the
        // graph does not accumulate a line for every key ever touched.
        if (ring.every((x) => x.mm <= REST_MM)) history.current.delete(slot);
        else history.current.set(slot, ring);
      }
      setDepth(nextDepth);
      setDown(nextDown);
      forceDraw((n) => n + 1);
    });
    return () => {
      stopped = true;
      off();
      void sd.stopTravelStream(device.id, TEST_POLL_MS);
      history.current.clear();
      rtStates.current.clear();
      lastSampleAt.current = 0;
      setHz(0);
      setDepth({});
      setDown(new Set());
    };
  }, [watching, device.id]);

  const labelOfSlot = useMemo(() => {
    const m = new Map<number, string>();
    for (const [slot, k] of keyBySlot) m.set(slot, k.label);
    return m;
  }, [keyBySlot]);

  const pct = (v: number) => Math.max(0, Math.min(100, (v / TOTAL_MM) * 100));

  // Which keys are actuated sits on the board panel's own heading line: it is
  // the board's status, and a row of its own under the board cost a line
  // whether or not anything was pressed. The pill is always there, hidden
  // while nothing is down: a status box sized to hold it came out a pixel
  // short of it, and the heading grew and shrank with every press, moving
  // the board under it (the owner's report, 11-29).
  const actuatedKeys =
    running && down.size > 0
      ? [...down]
          .map((s) => labelOfSlot.get(s))
          .filter(Boolean)
          .join(' + ')
      : '';
  const actuated = (
    <span className="act-test-status" aria-live="polite">
      <span className={`pill ok${actuatedKeys ? '' : ' is-idle'}`} aria-hidden={!actuatedKeys}>
        {t('act.test.actuated')}: {actuatedKeys || '—'}
      </span>
    </span>
  );

  return (
    <>
      <Panel
        title={t('act.test.title')}
        tip={t('act.test.sub')}
        actions={actuated}
        className="panel-board-first"
      >
        <div className="kb-with-rail">
          <KeyboardMap
            layout={layout}
            interactive={false}
            // An actuated key lights up; every key also carries its live depth as
            // a gauge, so a key pressed but NOT registering looks different from
            // one that is not pressed at all. That difference is the question.
            accent={(k) => (k.slot != null && down.has(k.slot) ? 'var(--green)' : undefined)}
            gauge={(k) => {
              if (k.slot == null) return undefined;
              const s = settings.get(k.slot);
              return {
                fillPct: pct(depth[k.slot] ?? 0),
                ticks: [
                  {
                    pct: pct(s?.actuationMm ?? KB_TRAVEL_RANGE.travel.default),
                    color: 'var(--accent)',
                  },
                ],
              };
            }}
          />
          <div className="kg-rail kg-rail-ghost" aria-hidden="true" />
        </div>
      </Panel>
      {/* The control that starts and stops the stream sits with what it
          drives: the graph's heading, with the stream's own status beside it. */}
      <Panel
        title={t('act.test.graph')}
        actions={
          <>
            {unsupported && <span className="hint">{t('act.test.unsupported')}</span>}
            {!running && stopNote && (
              <span className="hint">
                {t(stopNote === 'lost' ? 'act.test.lost' : 'act.test.startFailed')}
              </span>
            )}
            {running && hz > 0 && (
              <span className="hint">{t('act.test.rate', { n: hz.toFixed(1) })}</span>
            )}
            {running && <span className="hint">{t('act.testKeys.on')}</span>}
            <button
              className={`btn ${running ? '' : 'primary'}`}
              disabled={unsupported}
              onClick={() => {
                setStopNote(null);
                setRunning((r) => !r);
              }}
            >
              {running ? t('act.test.stop') : t('act.test.start')}
            </button>
          </>
        }
      >
        <TravelGraph
          history={history.current}
          labels={labelOfSlot}
          settings={settings}
          running={running}
        />
      </Panel>
    </>
  );
}

/** Graph geometry. Plain inline SVG, like the rest of this tab. */
const G = { w: 720, h: 200, padL: 26, padR: 8, padT: 8, padB: 10 };
const LINE_COLORS = [
  'var(--accent)',
  'var(--violet)',
  'var(--amber)',
  'var(--green)',
  'var(--magenta)',
];

/**
 * A clock that ticks every animation frame, so the graph scrolls with the
 * wall clock instead of with the sample stream.
 *
 * The window's right edge is "now", and `now` used to be read once per render
 * — and the only thing causing a render was a sample arriving. At ~6 samples a
 * second that meant the whole plot jumped 1/30th of its width, six times a
 * second: a stutter whose size was set by the poll interval and which got
 * worse exactly when the board was slowest to answer. Scrolling is a property
 * of time passing, not of data arriving.
 */
function useAnimationClock(active: boolean): number {
  const [t, setT] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    let raf = 0;
    const tick = () => {
      setT(Date.now());
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [active]);
  return t;
}

/**
 * Travel of every recently-active key over the last few seconds.
 *
 * One line per key, plus a shaded band from that key's actuation point down to
 * the bottom of the stroke — so "far enough to register" is a region you watch
 * the line enter, not a number to compare against. The segments where the key
 * was actually reported down are drawn thick, which is what makes rapid
 * trigger legible: with RT on, the line leaves and re-enters `down` without
 * ever coming back out of the band.
 *
 * The axes are drawn even with nothing to plot, so the panel keeps its height
 * when the test is stopped or idle instead of collapsing to a line of text.
 * "Press any key." is only shown while the test is running: a stopped test is
 * not listening, so inviting a key press there was wrong.
 */
function TravelGraph({
  history,
  labels,
  settings,
  running,
}: {
  history: Map<number, Sample[]>;
  labels: Map<number, string>;
  settings: Map<number, MagneticKeySettings>;
  running: boolean;
}) {
  const t = useT();
  const slots = [...history.keys()];
  // Ticks every frame whenever there is anything to draw, so the plot slides
  // smoothly rather than in one jump per sample.
  const now = useAnimationClock(slots.length > 0);
  const plotW = G.w - G.padL - G.padR;
  const plotH = G.h - G.padT - G.padB;
  const x = (ts: number) => G.padL + plotW * (1 - (now - ts) / WINDOW_MS);
  const y = (mm: number) => G.padT + plotH * Math.max(0, Math.min(1, mm / TOTAL_MM));

  return (
    <svg viewBox={`0 0 ${G.w} ${G.h}`} width="100%" role="img" aria-label={t('act.test.graph')}>
      {[0, 1, 2, 3, 4].map((mm) => (
        <g key={mm}>
          <line
            x1={G.padL}
            y1={y(mm)}
            x2={G.w - G.padR}
            y2={y(mm)}
            stroke="var(--line)"
            strokeWidth={0.5}
          />
          <text x={2} y={y(mm) + 3} fontSize={9} fill="var(--text-mut)">
            {mm}
          </text>
        </g>
      ))}
      {running && slots.length === 0 && (
        <text
          x={G.padL + plotW / 2}
          y={G.padT + plotH / 2}
          fontSize={12}
          textAnchor="middle"
          dominantBaseline="middle"
          fill="var(--text-mut)"
        >
          {t('act.test.waiting')}
        </text>
      )}
      {slots.map((slot, i) => {
        const ring = history.get(slot) ?? [];
        const color = LINE_COLORS[i % LINE_COLORS.length]!;
        const act = settings.get(slot)?.actuationMm ?? KB_TRAVEL_RANGE.travel.default;
        const segs = curveThrough(ring.map((s) => ({ x: x(s.t), y: y(s.mm) })));
        const line = pathOf(segs);
        // Where the key was down, cut out of the same curve so the thick
        // overlay follows the thin line exactly, from the threshold it crossed.
        const runs = downRuns(ring, segs, y).map(pathOf);
        return (
          <g key={slot}>
            <rect
              x={G.padL}
              y={y(act)}
              width={plotW}
              height={Math.max(0, y(TOTAL_MM) - y(act))}
              fill={color}
              opacity={0.05}
            />
            <line
              x1={G.padL}
              y1={y(act)}
              x2={G.w - G.padR}
              y2={y(act)}
              stroke={color}
              strokeWidth={0.8}
              strokeDasharray="3 3"
              opacity={0.6}
            />
            <path d={line} fill="none" stroke={color} strokeWidth={1.2} opacity={0.75} />
            {runs.map((d, j) => (
              <path key={j} d={d} fill="none" stroke={color} strokeWidth={3} />
            ))}
            <text x={G.padL + 4} y={G.padT + 12 + i * 12} fontSize={10} fill={color}>
              {labels.get(slot)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
