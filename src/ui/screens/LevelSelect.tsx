/**
 * Level select. Every level is in view at once, no scrolling: one washing line per difficulty,
 * garments pegged along it. The selected one opens in the panel on the right with how to fold
 * it and what a medal takes; its Play button is the main action and has focus.
 * Arrows move around the lines (up and down switch lines), Enter plays, Esc goes back.
 */
import { useMemo, useRef } from 'react';
import { TIER_ORDER, type LevelDef, type PlayMode } from '../../domain/progression/levels';
import { MEDAL_THRESHOLDS, medalFor, type Medal, type Tier } from '../../domain/scoring/types';
import { useGame, useSessionView } from '../GameContext';
import { useUi } from '../UiContext';
import { useHotkeys } from '../useHotkeys';
import { Button } from '../components/Button';
import { FoldDiagram } from '../components/FoldDiagram';
import { Icon } from '../components/Icon';
import { MedalSeal } from '../components/MedalSeal';
import { MEDAL_NAME } from '../medals';
import { Silhouette } from '../components/Silhouette';
import { Tag } from '../components/Tag';
import { hasMedal } from '../progress';
import screen from './Screen.module.css';
import styles from './LevelSelect.module.css';

const TIER_LABEL: Readonly<Record<Tier, string>> = {
  tutorial: 'Starter',
  everyday: 'Everyday',
  advanced: 'Tricky',
};

/** Medals in ascending order, for the "what it takes" list. */
const MEDAL_STEPS = [...MEDAL_THRESHOLDS].reverse().filter(([m]) => m !== 'perfect');

export function LevelSelect({
  mode,
  selectedId,
  onSelect,
  onMode,
  onBack,
}: {
  mode: PlayMode;
  selectedId: string;
  onSelect: (levelId: string) => void;
  onMode: (mode: PlayMode) => void;
  onBack: () => void;
}) {
  const { session, content } = useGame();
  const { openHelp } = useUi();
  const { save } = useSessionView();
  const levels = session.levels();
  const lineRef = useRef<HTMLDivElement>(null);

  const ordered = useMemo(() => {
    const tierOf = (l: LevelDef) => content.garments.get(l.garmentId)?.tier ?? 'everyday';
    return TIER_ORDER.map((tier) => ({
      tier,
      levels: levels.filter((l) => tierOf(l) === tier),
    })).filter((g) => g.levels.length > 0);
  }, [levels, content]);
  const flat = useMemo(() => ordered.flatMap((g) => g.levels), [ordered]);
  const rows = ordered.map((g) => g.levels);

  const selected = flat.find((l) => l.id === selectedId) ?? flat[0]!;
  const locked = (l: LevelDef) => mode === 'challenge' && !session.isUnlocked(l.id);
  const titleOf = (id: string) => levels.find((l) => l.id === id)?.title ?? id;
  const play = () => {
    if (!locked(selected)) void session.start(selected.id, mode);
  };
  const medals = levels.filter((l) => hasMedal(save.bests, l.id)).length;

  const select = (next: LevelDef) => {
    onSelect(next.id);
    // Roving focus: if a tag has focus, focus follows the selection.
    if (document.activeElement?.closest(`.${styles.rack}`)) {
      lineRef.current?.querySelector<HTMLElement>(`[data-level="${next.id}"]`)?.focus();
    }
  };
  const step = (delta: number) => {
    const i = flat.indexOf(selected);
    select(flat[Math.min(flat.length - 1, Math.max(0, i + delta))]!);
  };
  /** Up and down: same position on the next line, or its last garment if it is shorter. */
  const stepRow = (delta: number) => {
    const r = rows.findIndex((row) => row.includes(selected));
    const row = rows[r + delta];
    if (!row) return;
    select(row[Math.min(row.length - 1, rows[r]!.indexOf(selected))]!);
  };

  useHotkeys({
    ArrowLeft: () => step(-1),
    ArrowRight: () => step(1),
    ArrowUp: () => stepRow(-1),
    ArrowDown: () => stepRow(1),
    Home: () => step(-flat.length),
    End: () => step(flat.length),
    Enter: play,
    NumpadEnter: play,
    Escape: onBack,
    KeyH: openHelp,
    F1: openHelp,
  });

  return (
    <section className={styles.root} aria-labelledby="levels-title">
      <div className={screen.scrim} />

      <header className={styles.header}>
        <Button variant="chip" icon={<Icon name="back" />} onClick={onBack} keyHint="Esc">
          Back
        </Button>
        <h2 id="levels-title" className={styles.title}>
          Levels
        </h2>
        <div className={styles.modes} role="radiogroup" aria-label="Mode">
          {(['challenge', 'practice'] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={mode === m}
              className={styles.mode}
              onClick={() => onMode(m)}
            >
              {m === 'challenge' ? 'Challenge' : 'Practice'}
            </button>
          ))}
        </div>
        <span className={screen.stat}>
          <MedalSeal medal={medals > 0 ? 'gold' : 'none'} size={28} decorative />
          <span>
            <span className={screen.statValue}>{medals}</span> of{' '}
            <span className={screen.statValue}>{levels.length}</span> medals
          </span>
        </span>
      </header>

      <div className={styles.body}>
        <div ref={lineRef} className={styles.rack} role="radiogroup" aria-label="Level">
          {ordered.map((group) => (
            <div
              key={group.tier}
              className={styles.line}
              role="group"
              aria-label={TIER_LABEL[group.tier]}
            >
              <span className={styles.lineLabel} aria-hidden>
                {TIER_LABEL[group.tier]}
              </span>
              <div className={styles.tags}>
                {group.levels.map((l) => {
                  const isLocked = locked(l);
                  const best = save.bests[l.id];
                  const medal: Medal = best ? medalFor(best.quality) : 'none';
                  const manifest = content.garments.get(l.garmentId);
                  const isSelected = l.id === selected.id;
                  return (
                    <button
                      key={l.id}
                      type="button"
                      role="radio"
                      aria-checked={isSelected}
                      tabIndex={isSelected ? 0 : -1}
                      className={styles.tag}
                      data-level={l.id}
                      data-testid={`level-${l.id}`}
                      data-locked={isLocked || undefined}
                      aria-label={`${l.title}${isLocked ? ', locked' : medal !== 'none' && mode === 'challenge' ? `, ${MEDAL_NAME[medal]}` : ''}`}
                      onClick={() => onSelect(l.id)}
                      onDoubleClick={() => !isLocked && void session.start(l.id, mode)}
                      onKeyDown={(e) => {
                        // Enter on a focused tag plays it (Space only selects, like any radio).
                        if (e.key !== 'Enter') return;
                        e.preventDefault();
                        if (!isLocked) void session.start(l.id, mode);
                      }}
                    >
                      <span className={styles.peg} aria-hidden />
                      <span className={styles.tagBand} aria-hidden />
                      {manifest && (
                        <Silhouette
                          manifest={manifest}
                          colourId={l.colour}
                          size={48}
                          muted={isLocked}
                        />
                      )}
                      <span className={styles.tagTitle}>{l.title}</span>
                      <span className={styles.tagStatus} aria-hidden>
                        {isLocked ? (
                          <Icon name="lock" size={16} />
                        ) : mode === 'challenge' && medal !== 'none' ? (
                          <MedalSeal medal={medal} size={20} decorative />
                        ) : null}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        <Details
          level={selected}
          mode={mode}
          locked={locked(selected)}
          requires={selected.requires.filter((id) => !hasMedal(save.bests, id)).map(titleOf)}
          onPlay={play}
        />
      </div>
    </section>
  );
}

function Details({
  level,
  mode,
  locked,
  requires,
  onPlay,
}: {
  level: LevelDef;
  mode: PlayMode;
  locked: boolean;
  requires: readonly string[];
  onPlay: () => void;
}) {
  const { content } = useGame();
  const { save } = useSessionView();
  const bundle = useMemo(() => content.bundle(level.id), [content, level.id]);
  const target = bundle.targets[0];
  const best = save.bests[level.id];
  const bestMedal: Medal = best ? medalFor(best.quality) : 'none';

  return (
    <Tag className={styles.details} aria-labelledby="level-name">
      <div className={styles.detailsBody}>
        <div>
          <span className="eyebrow">{bundle.manifest.name}</span>
          <h3 id="level-name" className={styles.levelName}>
            {level.title}
          </h3>
          <p className={styles.blurb}>{level.blurb}</p>
          {target && (
            <>
              <span className="eyebrow">How to fold</span>
              <div className={styles.howTo}>
                <FoldDiagram bundle={bundle} size={target.steps.length > 2 ? 46 : 56} />
                <ol className={styles.steps}>
                  {target.steps.map((s, i) => (
                    <li key={i}>
                      <span className={styles.badge} aria-hidden>
                        {i + 1}
                      </span>
                      {s.label}
                    </li>
                  ))}
                </ol>
              </div>
            </>
          )}
        </div>

        <div className={styles.side}>
          {mode === 'practice' ? (
            <>
              <span className="eyebrow">Practice</span>
              <p className={styles.note}>Undo and a fold guide are on. Scores aren't saved.</p>
            </>
          ) : (
            <>
              <span className="eyebrow">Medals</span>
              <ul className={styles.medals}>
                {MEDAL_STEPS.map(([m, min]) => (
                  <li key={m} data-earned={best && best.quality >= min ? true : undefined}>
                    <MedalSeal medal={m} size={22} decorative />
                    <span>{MEDAL_NAME[m]}</span>
                    <span className={styles.medalMin}>{min}%</span>
                  </li>
                ))}
              </ul>
              {best && (
                <p className={styles.best}>
                  <span className="eyebrow">Your best</span>
                  <span className={styles.bestValue}>{best.quality}%</span>
                  {bestMedal === 'perfect' && <span className={styles.perfect}>Perfect</span>}
                </p>
              )}
            </>
          )}
        </div>
      </div>

      <div className={styles.playRow}>
        {locked ? (
          <p className={styles.lockedNote} role="status">
            <Icon name="lock" size={16} />
            Get a medal on {requires.join(' and ')} to open.
          </p>
        ) : null}
        <Button
          variant="primary"
          size="lg"
          autoFocus
          fullWidth
          disabled={locked}
          onClick={onPlay}
          keyHint="Enter"
        >
          {locked ? 'Locked' : `Play ${level.title}`}
        </Button>
      </div>
    </Tag>
  );
}
