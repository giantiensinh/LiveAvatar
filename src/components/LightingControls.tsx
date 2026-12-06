import type { KeyboardEvent, PointerEvent } from 'react';
import { colorHex, DEFAULT_LIGHTING, type LightingSettings } from 'mesh-avatar';
import { text, type Lang } from '../i18n';

interface Props {
  value: LightingSettings;
  onChange: (value: LightingSettings) => void;
  presets: (LightingSettings | null)[];
  onApplyPreset: (slot: number) => void;
  onSavePreset: (index: number) => void;
  lang: Lang;
}

export function LightingControls({ value, onChange, presets, onApplyPreset, onSavePreset, lang }: Props) {
  const t = text[lang];
  type SliderKey =
    | 'z'
    | 'reach'
    | 'intensity'
    | 'ambient'
    | 'strength'
    | 'softness'
    | 'specular'
    | 'rim'
    | 'detail';

  const slider = (key: SliderKey, label: string, min: number, max: number) => (
    <label className="slider-row" key={key}>
      <div className="slider-head">
        <span>{label}</span>
        <span className="mono">{value[key].toFixed(2)}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step="0.01"
        value={value[key]}
        onChange={(e) => onChange({ ...value, [key]: Number(e.target.value) })}
      />
    </label>
  );

  return (
    <div className="panel-stack">
      <div className="card">
        <label className="toggle-row">
          <input
            type="checkbox"
            checked={value.enabled}
            onChange={(e) => onChange({ ...value, enabled: e.target.checked })}
          />
          <span>{t.enableLighting}</span>
        </label>
        <p className="hint">{t.lightHandleHint}</p>
      </div>

      <fieldset className="card fieldset" disabled={!value.enabled}>
        <div className="color-grid">
          <label className="color-field">
            <span>{t.lightColor}</span>
            <input
              type="color"
              value={colorHex(value.color)}
              onChange={(e) => onChange({ ...value, color: parseInt(e.target.value.slice(1), 16) })}
            />
          </label>
          <label className="color-field">
            <span>{t.ambientColor}</span>
            <input
              type="color"
              value={colorHex(value.ambientColor)}
              onChange={(e) => onChange({ ...value, ambientColor: parseInt(e.target.value.slice(1), 16) })}
            />
          </label>
        </div>

        {slider('z', t.lightHeight, 0.1, 2)}
        {slider('reach', t.lightReach, 0.2, 3)}
        {slider('intensity', t.lightIntensity, 0, 2)}
        {slider('ambient', t.ambient, 0, 1)}
      </fieldset>

      <fieldset className="card fieldset" disabled={!value.enabled}>
        {slider('strength', t.strength, 0, 1)}
        {slider('softness', t.softness, 0, 1)}
        {slider('specular', t.specular, 0, 1)}
        {slider('rim', t.rim, 0, 1)}
        {slider('detail', t.detail, 0, 1)}

        <label className="field-col">
          <span>{t.shadingMode}</span>
          <select
            value={value.mode}
            onChange={(e) => onChange({ ...value, mode: e.target.value as 'soft' | 'cel' })}
          >
            <option value="soft">{t.soft}</option>
            <option value="cel">{t.cel}</option>
          </select>
        </label>

        <label className="toggle-row">
          <input
            type="checkbox"
            checked={value.shadow}
            onChange={(e) => onChange({ ...value, shadow: e.target.checked })}
          />
          <span>{t.dropShadow}</span>
        </label>

        <button type="button" className="btn btn-secondary" onClick={() => onChange({ ...DEFAULT_LIGHTING })}>
          {t.resetLighting}
        </button>
      </fieldset>

      <div className="card">
        <div className="section-label">{t.presets}</div>
        <div className="preset-grid">
          {presets.map((item, i) => (
            <div className="preset-item" key={i}>
              <button
                type="button"
                className="preset-apply"
                disabled={!item}
                onClick={() => onApplyPreset(i + 1)}
                title={`Shift+${i + 1}`}
              >
                <kbd>⇧{i + 1}</kbd>
                {item ? (
                  <span
                    className={`swatch${item.enabled ? '' : ' off'}`}
                    style={
                      item.enabled
                        ? {
                            background: `linear-gradient(135deg, ${colorHex(item.color)} 50%, ${colorHex(
                              item.ambientColor
                            )} 50%)`,
                          }
                        : undefined
                    }
                  />
                ) : (
                  <span className="muted">{t.presetEmpty}</span>
                )}
              </button>
              <button type="button" className="preset-save" onClick={() => onSavePreset(i)}>
                {t.presetSave}
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function LightHandle({
  value,
  onChange,
  hint,
}: {
  value: LightingSettings;
  onChange: (next: LightingSettings) => void;
  hint: string;
}) {
  if (!value.enabled) return null;

  const updatePos = (e: PointerEvent<HTMLButtonElement>) => {
    const parent = e.currentTarget.parentElement;
    if (!parent) return;
    const bounds = parent.getBoundingClientRect();
    onChange({
      ...value,
      x: Math.max(0, Math.min(1, (e.clientX - bounds.left) / bounds.width)),
      y: Math.max(0, Math.min(1, (e.clientY - bounds.top) / bounds.height)),
    });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    const step = e.shiftKey ? 0.1 : 0.02;
    const map: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const delta = map[e.key];
    if (!delta) return;
    e.preventDefault();
    onChange({
      ...value,
      x: Math.max(0, Math.min(1, value.x + delta[0])),
      y: Math.max(0, Math.min(1, value.y + delta[1])),
    });
  };

  return (
    <button
      type="button"
      className="light-handle"
      title={hint}
      style={{ left: `${value.x * 100}%`, top: `${value.y * 100}%` }}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        updatePos(e);
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) updatePos(e);
      }}
      onPointerUp={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
      }}
      onKeyDown={onKeyDown}
    >
      ☀
    </button>
  );
}
