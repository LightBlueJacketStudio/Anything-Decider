"use client";

import {
  type CSSProperties,
  type FormEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

type RollSession = {
  id: string;
  createdAt: string;
  options: string[];
  weights?: number[];
  results: string[];
};

const HISTORY_KEY = "anything-decider-history";
const RESULT_PAGE_SIZE = 100;
const starterOptions = ["Tacos", "Pizza", "Sushi"];
const rollPresets = [1, 10, 100, 250, 500, 1000];
const pipPatterns: Record<number, number[]> = {
  1: [4],
  2: [0, 8],
  3: [0, 4, 8],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8],
};

function makeId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function wait(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function waitForVisiblePaint() {
  if (document.visibilityState !== "visible") {
    await new Promise<void>((resolve) => {
      document.addEventListener("visibilitychange", () => resolve(), { once: true });
    });
  }
  await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
  await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
}

function formatTime(value: string) {
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));
}

function clampRollCount(value: number) {
  return Math.max(1, Math.min(1000, Math.round(value || 1)));
}

function optionColor(index: number) {
  return `hsl(${(202 + index * 47) % 360} 68% 46%)`;
}

function faceForOption(option: string, options: string[]) {
  return (Math.max(0, options.indexOf(option)) % 6) + 1;
}

function optionIndex(option: string, options: string[]) {
  return Math.max(0, options.indexOf(option));
}

function weightedPick(options: string[], weights: number[]) {
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let cursor = Math.random() * total;

  for (let index = 0; index < options.length; index += 1) {
    cursor -= weights[index];
    if (cursor <= 0) return options[index];
  }

  return options[options.length - 1];
}

function DiceFace({
  face,
  color,
  rolling = false,
  small = false,
}: {
  face: number;
  color: string;
  rolling?: boolean;
  small?: boolean;
}) {
  const activePips = pipPatterns[face] ?? pipPatterns[1];
  const style = { "--outcome-color": color } as CSSProperties;

  return (
    <div
      className={`dice-face ${rolling ? "is-tumbling" : ""} ${small ? "dice-small" : ""}`}
      style={style}
      aria-hidden={small ? true : undefined}
      aria-label={small ? undefined : `Dice face showing ${face}`}
      role={small ? undefined : "img"}
    >
      {Array.from({ length: 9 }, (_, index) => (
        <span className={activePips.includes(index) ? "pip-on" : ""} key={index} />
      ))}
    </div>
  );
}

export default function Home() {
  const [options, setOptions] = useState(starterOptions);
  const [weights, setWeights] = useState([1, 1, 1]);
  const [draft, setDraft] = useState("");
  const [rollCount, setRollCount] = useState(10);
  const [history, setHistory] = useState<RollSession[]>([]);
  const [activeSession, setActiveSession] = useState<RollSession | null>(null);
  const [isRolling, setIsRolling] = useState(false);
  const [animationStarted, setAnimationStarted] = useState(false);
  const [animationDuration, setAnimationDuration] = useState(3000);
  const [settledCount, setSettledCount] = useState(0);
  const [resultPage, setResultPage] = useState(0);
  const [error, setError] = useState("");
  const sequenceToken = useRef(0);
  const progressTimer = useRef<number | null>(null);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(HISTORY_KEY);
      if (saved) setHistory(JSON.parse(saved));
    } catch {
      setHistory([]);
    }
  }, []);

  useEffect(() => {
    if (history.length) {
      window.localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
    } else {
      window.localStorage.removeItem(HISTORY_KEY);
    }
  }, [history]);

  const normalizedChances = useMemo(() => {
    const total = weights.reduce((sum, weight) => sum + weight, 0) || 1;
    return weights.map((weight) => (weight / total) * 100);
  }, [weights]);

  const counts = useMemo(() => {
    if (!activeSession) return [];
    const tally = new Map(activeSession.options.map((option) => [option, 0]));
    activeSession.results.forEach((result) => {
      tally.set(result, (tally.get(result) ?? 0) + 1);
    });
    return [...tally.entries()].sort((a, b) => b[1] - a[1]);
  }, [activeSession]);

  const winner = counts[0]?.[0];
  const pageCount = activeSession
    ? Math.ceil(activeSession.results.length / RESULT_PAGE_SIZE)
    : 0;
  const pagedResults = activeSession
    ? activeSession.results.slice(
        resultPage * RESULT_PAGE_SIZE,
        (resultPage + 1) * RESULT_PAGE_SIZE,
      )
    : [];

  function resetEqualChances() {
    setWeights(options.map(() => 1));
  }

  function addOption(event: FormEvent) {
    event.preventDefault();
    const clean = draft.trim();
    if (!clean) return;
    if (options.length >= 10) {
      setError("Keep it focused - up to 10 options.");
      return;
    }
    if (options.some((option) => option.toLowerCase() === clean.toLowerCase())) {
      setError("That option is already in the mix.");
      return;
    }
    setOptions((current) => [...current, clean]);
    setWeights((current) => [...current, 1]);
    setDraft("");
    setError("");
  }

  function removeOption(index: number) {
    setOptions((current) => current.filter((_, itemIndex) => itemIndex !== index));
    setWeights((current) => current.filter((_, itemIndex) => itemIndex !== index));
    setError("");
  }

  function updateWeight(index: number, value: number) {
    setWeights((current) =>
      current.map((weight, itemIndex) =>
        itemIndex === index ? Math.max(1, Math.min(100, value)) : weight,
      ),
    );
  }

  function backToDecision() {
    sequenceToken.current += 1;
    if (progressTimer.current !== null) {
      window.clearInterval(progressTimer.current);
      progressTimer.current = null;
    }
    setIsRolling(false);
    setAnimationStarted(false);
    setSettledCount(0);
    setActiveSession(null);
    setResultPage(0);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function roll() {
    if (isRolling) return;
    if (options.length < 2) {
      setError("Add at least two options before rolling.");
      return;
    }

    const token = sequenceToken.current + 1;
    sequenceToken.current = token;
    const optionSnapshot = [...options];
    const weightSnapshot = [...weights];
    const plannedResults = Array.from({ length: rollCount }, () =>
      weightedPick(optionSnapshot, weightSnapshot),
    );
    const session: RollSession = {
      id: makeId(),
      createdAt: new Date().toISOString(),
      options: optionSnapshot,
      weights: weightSnapshot,
      results: plannedResults,
    };
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const duration = reduceMotion
      ? 120
      : Math.min(15000, Math.max(2800, rollCount * 14));

    setAnimationDuration(duration);
    setError("");
    setResultPage(0);
    setSettledCount(0);
    setAnimationStarted(false);
    setIsRolling(true);
    setActiveSession(session);
    window.scrollTo({ top: 0, behavior: reduceMotion ? "auto" : "smooth" });

    await waitForVisiblePaint();
    if (sequenceToken.current !== token) return;
    document.getElementById("dice-wall-card")?.scrollIntoView({
      behavior: reduceMotion ? "auto" : "smooth",
      block: "start",
    });
    await wait(reduceMotion ? 20 : 520);
    await waitForVisiblePaint();
    if (sequenceToken.current !== token) return;

    setAnimationStarted(true);
    const startedAt = performance.now();
    progressTimer.current = window.setInterval(() => {
      const elapsed = performance.now() - startedAt;
      const nextCount = Math.min(
        rollCount,
        Math.floor((elapsed / duration) * rollCount),
      );
      setSettledCount(nextCount);
    }, reduceMotion ? 20 : 80);

    await wait(duration + (reduceMotion ? 40 : 650));
    if (sequenceToken.current !== token) return;

    if (progressTimer.current !== null) {
      window.clearInterval(progressTimer.current);
      progressTimer.current = null;
    }
    setSettledCount(rollCount);
    setHistory((current) => [session, ...current].slice(0, 30));
    setIsRolling(false);
    setAnimationStarted(false);
  }

  function openHistorySession(session: RollSession) {
    const restoredWeights = session.weights?.length === session.options.length
      ? session.weights
      : session.options.map(() => 1);
    setOptions(session.options);
    setWeights(restoredWeights);
    setRollCount(session.results.length);
    setResultPage(0);
    setActiveSession(session);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function clearHistory() {
    setHistory([]);
  }

  if (activeSession) {
    const total = activeSession.results.length;
    const sessionWeights = activeSession.weights?.length === activeSession.options.length
      ? activeSession.weights
      : activeSession.options.map(() => 1);
    const sessionWeightTotal = sessionWeights.reduce((sum, weight) => sum + weight, 0) || 1;

    return (
      <main className="app-shell">
        <header className="topbar">
          <button className="brand" type="button" onClick={backToDecision}>
            <span className="brand-mark" aria-hidden="true"><i /><i /><i /></span>
            Anything Decider
          </button>
          <button className="text-link" type="button" onClick={backToDecision}>
            {isRolling ? "Stop experiment" : "New decision"} <span aria-hidden="true">-&gt;</span>
          </button>
        </header>

        {isRolling && (
          <section className="results-hero rolling-stage">
            <div className="scribble-note" aria-hidden="true">
              {animationStarted ? `${total.toLocaleString()} dice in motion` : "getting the wall ready"}
            </div>
            <p className="eyebrow">THE DICE WALL IS IN MOTION</p>
            <h1>{animationStarted ? "Let them tumble." : "Ready when visible."}</h1>
            <p className="result-note">
              {animationStarted
                ? "Every cell changes color as its roll locks into place."
                : "The experiment will begin as soon as this view is on screen."}
            </p>
          </section>
        )}

        <section className="result-details">
          <article className="result-card dice-wall-card" id="dice-wall-card">
            <div className="section-heading">
              <div>
                <p className="section-label">LIVE ROLL WALL</p>
                <h2>
                  {isRolling
                    ? animationStarted
                      ? "Different speeds, one finish line"
                      : "Waiting for the curtain"
                    : `${winner} led the experiment`}
                </h2>
              </div>
              <span className="stamp">
                {isRolling
                  ? `${settledCount.toLocaleString()} / ${total.toLocaleString()} settled`
                  : `${total.toLocaleString()} complete`}
              </span>
            </div>
            {isRolling && (
              <div className="progress-cluster" aria-live="polite">
                <div
                  className="roll-progress"
                  role="progressbar"
                  aria-label="Dice rolling progress"
                  aria-valuemin={0}
                  aria-valuemax={total}
                  aria-valuenow={settledCount}
                >
                  <span style={{ width: `${(settledCount / total) * 100}%` }} />
                </div>
                <p>{Math.round((settledCount / total) * 100)}% confirmed</p>
              </div>
            )}
            <div className={`dice-wall ${isRolling ? "wall-running" : "wall-complete"}`}>
              {activeSession.results.map((result, index) => {
                const resultOptionIndex = optionIndex(result, activeSession.options);
                const delay = isRolling
                  ? Math.round((index / Math.max(1, total - 1)) * animationDuration)
                  : 0;
                const style = {
                  "--settle-delay": `${delay}ms`,
                  "--spin-speed": `${430 + ((index * 83) % 720)}ms`,
                  "--outcome-color": optionColor(resultOptionIndex),
                } as CSSProperties;

                return (
                  <div
                    className={`dice-wall-cell ${
                      isRolling
                        ? animationStarted
                          ? "settling"
                          : "queued"
                        : "settled"
                    }`}
                    style={style}
                    key={`${activeSession.id}-${index}`}
                  >
                    <DiceFace
                      face={(resultOptionIndex % 6) + 1}
                      color={optionColor(resultOptionIndex)}
                      rolling={isRolling && animationStarted}
                      small
                    />
                    <span>{result}</span>
                    <b>{String(index + 1).padStart(3, "0")}</b>
                  </div>
                );
              })}
            </div>
            {!isRolling && (
              <div className="compact-verdict">
                <p>
                  <span>Top result</span>
                  <strong>{winner}</strong>
                  <small>
                    {counts[0]?.[1].toLocaleString()} of {total.toLocaleString()} rolls
                  </small>
                </p>
                <div className="result-actions">
                  <button className="primary-button" type="button" onClick={roll}>
                    <span aria-hidden="true">ROLL</span>
                    Run again
                  </button>
                  <button className="secondary-button" type="button" onClick={backToDecision}>
                    Edit experiment
                  </button>
                </div>
              </div>
            )}
          </article>

          {!isRolling && (
            <>
              <article className="result-card distribution-card">
                <div className="section-heading">
                  <div>
                    <p className="section-label">ROLL DISTRIBUTION</p>
                    <h2>Where the dice actually landed</h2>
                  </div>
                  <span className="hand-note">expected vs. actual</span>
                </div>
                <div className="distribution-chart">
                  {counts.map(([option, count], index) => {
                    const originalIndex = optionIndex(option, activeSession.options);
                    const actualPercent = (count / total) * 100;
                    const expectedPercent = (sessionWeights[originalIndex] / sessionWeightTotal) * 100;
                    return (
                      <div className="distribution-row" key={option}>
                        <div className="distribution-label">
                          <span
                            className="chart-dot"
                            style={{ background: optionColor(originalIndex) }}
                            aria-hidden="true"
                          />
                          <strong>{option}</strong>
                          <small>target {expectedPercent.toFixed(1)}%</small>
                        </div>
                        <div className="chart-track">
                          <span
                            style={{
                              width: `${actualPercent}%`,
                              background: optionColor(originalIndex),
                            }}
                          />
                          <i style={{ left: `${expectedPercent}%` }} aria-hidden="true" />
                        </div>
                        <div className="chart-value">
                          <strong>{count.toLocaleString()}</strong>
                          <span>{actualPercent.toFixed(1)}%</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </article>

              <article className="result-card roll-log-card">
                <div className="section-heading">
                  <div>
                    <p className="section-label">ROLL LOG</p>
                    <h2>Every confirmed result</h2>
                  </div>
                  <span className="stamp">
                    {pageCount > 1 ? `page ${resultPage + 1} / ${pageCount}` : `${total} total`}
                  </span>
                </div>
                <div className="roll-grid">
                  {pagedResults.map((result, index) => {
                    const globalIndex = resultPage * RESULT_PAGE_SIZE + index;
                    const resultOptionIndex = optionIndex(result, activeSession.options);
                    return (
                      <div
                        className="roll-chip revealed"
                        style={{
                          "--outcome-color": optionColor(resultOptionIndex),
                          background: `color-mix(in srgb, ${optionColor(resultOptionIndex)} 18%, #fffdf8)`,
                        } as CSSProperties}
                        key={`${result}-${globalIndex}`}
                      >
                        <DiceFace
                          face={(resultOptionIndex % 6) + 1}
                          color={optionColor(resultOptionIndex)}
                          small
                        />
                        <span>#{String(globalIndex + 1).padStart(3, "0")}</span>
                        <strong>{result}</strong>
                      </div>
                    );
                  })}
                </div>
                {pageCount > 1 && (
                  <nav className="pagination" aria-label="Roll result pages">
                    <button
                      type="button"
                      disabled={resultPage === 0}
                      onClick={() => setResultPage((page) => Math.max(0, page - 1))}
                    >
                      Previous
                    </button>
                    <div>
                      {Array.from({ length: pageCount }, (_, index) => (
                        <button
                          className={resultPage === index ? "active-page" : ""}
                          type="button"
                          aria-label={`Go to result page ${index + 1}`}
                          aria-current={resultPage === index ? "page" : undefined}
                          onClick={() => setResultPage(index)}
                          key={index}
                        >
                          {index + 1}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      disabled={resultPage === pageCount - 1}
                      onClick={() => setResultPage((page) => Math.min(pageCount - 1, page + 1))}
                    >
                      Next
                    </button>
                  </nav>
                )}
              </article>
            </>
          )}
        </section>
      </main>
    );
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true"><i /><i /><i /></span>
          Anything Decider
        </div>
        <a className="text-link" href="#history">
          Past rolls <span aria-hidden="true">↓</span>
        </a>
      </header>

      <section className="intro">
        <div className="intro-number" aria-hidden="true">weighted luck</div>
        <p className="eyebrow">A TINY MACHINE FOR BIG INDECISION</p>
        <h1>Can&apos;t decide?<br /><em>Roll with it.</em></h1>
        <p>Set the contenders, tune their odds, and watch the whole experiment unfold one colorful die at a time.</p>
        <span className="intro-arrow" aria-hidden="true">↘</span>
      </section>

      <section className="decision-panel" aria-labelledby="options-heading">
        <div className="panel-main">
          <div className="section-heading options-heading">
            <div>
              <p className="step-label"><span>01</span> THE CONTENDERS + ODDS</p>
              <h2 id="options-heading">Who gets how much chance?</h2>
            </div>
            <button className="equal-button" type="button" onClick={resetEqualChances}>
              Reset equal
            </button>
          </div>

          <div className="option-list" aria-live="polite">
            {options.map((option, index) => (
              <div
                className="option-row weighted-option"
                style={{ "--option-color": optionColor(index) } as CSSProperties}
                key={`${option}-${index}`}
              >
                <div className="option-mainline">
                  <span className="option-number">{String(index + 1).padStart(2, "0")}</span>
                  <DiceFace face={(index % 6) + 1} color={optionColor(index)} small />
                  <span className="option-name">{option}</span>
                  <strong className="chance-value">{normalizedChances[index].toFixed(1)}%</strong>
                  <button
                    className="remove-button"
                    type="button"
                    onClick={() => removeOption(index)}
                    aria-label={`Remove ${option}`}
                  >
                    x
                  </button>
                </div>
                <div className="chance-control">
                  <label htmlFor={`chance-${index}`}>Relative chance</label>
                  <input
                    id={`chance-${index}`}
                    type="range"
                    min="1"
                    max="100"
                    value={weights[index]}
                    onChange={(event) => updateWeight(index, Number(event.target.value))}
                    style={{ accentColor: optionColor(index) }}
                  />
                  <span>{weights[index]}</span>
                </div>
              </div>
            ))}
          </div>

          <form className="add-form" onSubmit={addOption}>
            <label className="sr-only" htmlFor="new-option">Add another option</label>
            <span aria-hidden="true">+</span>
            <input
              id="new-option"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="Write in another contender"
              maxLength={48}
            />
            <button type="submit" disabled={!draft.trim()}>Add it</button>
          </form>
          {error && <p className="error-message" role="alert">{error}</p>}
        </div>

        <aside className="roll-settings">
          <div className="tape" aria-hidden="true" />
          <p className="step-label"><span>02</span> SIZE THE EXPERIMENT</p>
          <h2>How many throws?</h2>
          <p>Enter any number up to 1,000, use the range, or jump to a useful sample size.</p>

          <label className="manual-roll-label" htmlFor="manual-rolls">Exact roll count</label>
          <div className="manual-roll-input">
            <input
              id="manual-rolls"
              type="number"
              min="1"
              max="1000"
              value={rollCount}
              onChange={(event) => {
                if (event.target.value !== "") {
                  setRollCount(clampRollCount(Number(event.target.value)));
                }
              }}
              onBlur={(event) => setRollCount(clampRollCount(Number(event.target.value)))}
            />
            <span>ROLLS</span>
          </div>

          <input
            className="range roll-range"
            type="range"
            min="1"
            max="1000"
            value={rollCount}
            onChange={(event) => setRollCount(Number(event.target.value))}
            aria-label="Number of rolls"
          />
          <div className="preset-markers" aria-label="Suggested roll counts">
            {rollPresets.map((preset) => (
              <button
                className={rollCount === preset ? "active-marker" : ""}
                type="button"
                onClick={() => setRollCount(preset)}
                key={preset}
              >
                {preset.toLocaleString()}
              </button>
            ))}
          </div>

          <button className="roll-button" type="button" onClick={roll}>
            <span aria-hidden="true">ROLL {rollCount.toLocaleString()} DICE</span>
            <b aria-hidden="true">→</b>
          </button>
          <p className="odds-note">
            The wall settles in about {Math.ceil(Math.min(15000, Math.max(2800, rollCount * 14)) / 1000)} seconds.
          </p>
        </aside>
      </section>

      <section className="history-section" id="history">
        <div className="section-heading">
          <div>
            <p className="section-label">FIELD NOTES</p>
            <h2>Previous experiments</h2>
          </div>
          {history.length > 0 && (
            <button className="clear-button" type="button" onClick={clearHistory}>Tear out notes</button>
          )}
        </div>

        {history.length === 0 ? (
          <div className="empty-history">
            <DiceFace face={3} color={optionColor(1)} small />
            <div>
              <h3>The notebook is empty.</h3>
              <p>Your rolls will be kept here, privately on this device.</p>
            </div>
          </div>
        ) : (
          <div className="history-list">
            {history.map((session, index) => (
              <button
                className="history-item"
                type="button"
                key={session.id}
                onClick={() => openHistorySession(session)}
              >
                <span className="history-index">{String(index + 1).padStart(2, "0")}</span>
                <span className="history-copy">
                  <strong>{session.results.length.toLocaleString()} rolls / {session.options.length} contenders</strong>
                  <small>{session.options.join(" / ")}</small>
                </span>
                <span className="history-time">{formatTime(session.createdAt)}</span>
                <span className="history-arrow" aria-hidden="true">↗</span>
              </button>
            ))}
          </div>
        )}
      </section>

      <footer>
        <span>Anything Decider / Probability Department</span>
        <span>Nothing leaves this device.</span>
      </footer>
    </main>
  );
}
