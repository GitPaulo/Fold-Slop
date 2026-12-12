/**
 * Folding assists tuning panel, for play-testing (`?assists`). Plain DOM, outside the React UI.
 *
 * Presets first (the recommended one marked), sliders below for fine tuning. Choices are kept in
 * localStorage so a reload keeps them. Without `?assists` the game plays with every assist off.
 */
import {
  ASSIST_PRESETS,
  RECOMMENDED_PRESET,
  type AssistPreset,
  type AssistSettings,
} from '../domain/folding/assists';

const KEY = 'foldslop.assists.v1';

export interface TuningState extends AssistSettings {
  /** Stacked edges are pinched through every layer (physics, on by default). */
  readonly pinch: boolean;
}

export interface AssistPanel {
  readonly state: () => TuningState;
  dispose(): void;
}

function load(): TuningState {
  const base: TuningState = { ...ASSIST_PRESETS[RECOMMENDED_PRESET], pinch: true };
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return base;
    const v = JSON.parse(raw) as Partial<TuningState>;
    const num = (x: unknown, d: number, max: number) =>
      typeof x === 'number' && Number.isFinite(x) ? Math.min(max, Math.max(0, x)) : d;
    const bool = (x: unknown, d: boolean) => (typeof x === 'boolean' ? x : d);
    return {
      marker: bool(v.marker, base.marker),
      place: bool(v.place, base.place),
      pinch: bool(v.pinch, base.pinch),
      span: num(v.span, base.span, 0.34),
      magnet: num(v.magnet, base.magnet, 0.06),
      rails: num(v.rails, base.rails, 1),
    };
  } catch {
    return base;
  }
}

const CSS = `
.fs-assists{position:fixed;right:16px;top:50%;transform:translateY(-50%);z-index:50;width:248px;
  background:#fbf8f1;color:#1b2a4a;border:1.5px solid #1b2a4a;border-radius:6px;
  font:13px/1.35 system-ui,sans-serif;box-shadow:0 6px 24px rgba(27,42,74,.18);user-select:none}
.fs-assists header{display:flex;justify-content:space-between;align-items:center;padding:8px 10px;
  border-bottom:1px dashed #1b2a4a55;font-weight:700;letter-spacing:.04em;text-transform:uppercase;
  font-size:11px}
.fs-assists header button{border:0;background:none;color:inherit;font:inherit;cursor:pointer}
.fs-assists .body{padding:8px 10px 10px;display:grid;gap:9px}
.fs-assists .presets{display:grid;grid-template-columns:repeat(3,1fr);gap:4px}
.fs-assists .presets button{padding:6px 0 5px;border:1.5px solid #1b2a4a;border-radius:4px;
  background:#fff;color:#1b2a4a;font:600 12px system-ui,sans-serif;cursor:pointer;line-height:1.1}
.fs-assists .presets button small{display:block;font-weight:500;font-size:9.5px;opacity:.7}
.fs-assists .presets button[aria-pressed=true]{background:#1b2a4a;color:#fbf8f1}
.fs-assists label{display:grid;gap:2px}
.fs-assists .row{display:flex;gap:7px;align-items:center}
.fs-assists .top{display:flex;justify-content:space-between}
.fs-assists output{font-variant-numeric:tabular-nums;opacity:.8}
.fs-assists input[type=range]{width:100%;accent-color:#2f7d5b}
.fs-assists input[type=checkbox]{accent-color:#2f7d5b}
.fs-assists .note{font-size:11px;opacity:.7}
.fs-assists.collapsed .body{display:none}
`;

export function createAssistPanel(onChange: (s: TuningState) => void): AssistPanel {
  let state = load();
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);
  const root = document.createElement('section');
  root.className = 'fs-assists';
  root.setAttribute('aria-label', 'Folding assists');
  // Sliders and checkboxes take keys; the game's keyboard controls must not see them.
  for (const t of ['keydown', 'keyup', 'pointerdown', 'wheel'] as const)
    root.addEventListener(t, (e) => e.stopPropagation());
  document.body.append(root);

  const matches = (p: AssistPreset) => {
    const a = ASSIST_PRESETS[p];
    return (Object.keys(a) as (keyof AssistSettings)[]).every(
      (k) => Math.abs(Number(a[k]) - Number(state[k])) < 1e-9,
    );
  };
  const set = (next: Partial<TuningState>, redraw = true) => {
    state = { ...state, ...next };
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch {
      /* private mode: settings last for this page only */
    }
    // Redrawing under a slider being dragged would drop the drag: update its label instead.
    if (redraw) render();
    else
      for (const b of root.querySelectorAll<HTMLElement>('[data-preset]'))
        b.setAttribute('aria-pressed', String(matches(b.dataset.preset as AssistPreset)));
    onChange(state);
  };
  const shown = (v: number, unit: string) => (v === 0 ? 'off' : `${Math.round(v)} ${unit}`);

  const slider = (
    key: 'span' | 'magnet' | 'rails',
    label: string,
    max: number,
    step: number,
    scale: number,
    unit: string,
    hint: string,
  ) => {
    const value = state[key] * scale;
    return `<label title="${hint}"><span class="top"><b>${label}</b><output>${shown(value, unit)}</output></span>
      <input type="range" data-key="${key}" data-scale="${scale}" data-unit="${unit}" min="0"
        max="${max}" step="${step}" value="${value}"></label>`;
  };
  const check = (key: 'marker' | 'place' | 'pinch', label: string, hint: string) =>
    `<label class="row" title="${hint}"><input type="checkbox" data-key="${key}" ${
      state[key] ? 'checked' : ''
    }><span>${label}</span></label>`;

  let collapsed = false;
  function render() {
    const preset = (['off', 'gentle', 'full'] as const).map(
      (p) =>
        `<button type="button" data-preset="${p}" aria-pressed="${matches(p)}">${
          p[0]!.toUpperCase() + p.slice(1)
        }${p === RECOMMENDED_PRESET ? '<small>recommended</small>' : '<small>&nbsp;</small>'}</button>`,
    );
    root.classList.toggle('collapsed', collapsed);
    root.innerHTML = `<header><span>Folding assists</span>
      <button type="button" data-collapse aria-expanded="${!collapsed}">${collapsed ? 'Show' : 'Hide'}</button></header>
      <div class="body">
        <div class="presets">${preset.join('')}</div>
        ${slider('rails', 'Fold rail', 100, 5, 100, '%', 'Carrying across the fold line follows the ideal arc.')}
        ${slider('magnet', 'Landing magnet', 6, 1, 100, 'cm', 'Near where it belongs, the hand is pulled onto it.')}
        ${slider('span', 'Hand span', 34, 2, 100, 'cm', 'Hold a stretch of the edge, like two hands.')}
        ${check('marker', 'Landing marker', 'A ring where the held point belongs.')}
        ${check('place', "Place, don't drop", 'Letting go lowers the cloth onto the stack first.')}
        ${check('pinch', 'Pinch stacked edges', 'Grabbing the very edge of a stack holds every layer.')}
        <div class="note">Changes apply from your next grab.</div>
      </div>`;
  }
  root.addEventListener('click', (e) => {
    const el = e.target as HTMLElement;
    const preset = el.closest<HTMLElement>('[data-preset]')?.dataset.preset as
      AssistPreset | undefined;
    if (preset) set({ ...ASSIST_PRESETS[preset] });
    else if (el.closest('[data-collapse]')) {
      collapsed = !collapsed;
      render();
    }
  });
  root.addEventListener('input', (e) => {
    const el = e.target as HTMLInputElement;
    const key = el.dataset.key as keyof TuningState | undefined;
    if (!key) return;
    if (el.type === 'checkbox') {
      set({ [key]: el.checked });
      return;
    }
    const out = el.closest('label')?.querySelector('output');
    if (out) out.textContent = shown(Number(el.value), el.dataset.unit ?? '');
    set({ [key]: Number(el.value) / Number(el.dataset.scale) }, false);
  });
  render();
  onChange(state);

  return {
    state: () => state,
    dispose() {
      root.remove();
      style.remove();
    },
  };
}
