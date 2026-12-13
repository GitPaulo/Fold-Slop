import { Group, Modal, SegmentedControl, Slider, Stack, Switch } from '@mantine/core';
import { useState } from 'react';
import type { Settings } from '../../application/ports';
import { useGame, useSessionView } from '../GameContext';
import { Button } from './Button';
import { Icon } from './Icon';
import modal from './Modal.module.css';
import styles from './SettingsModal.module.css';

const REPO_URL = 'https://github.com/GitPaulo/Fold-Slop';

const percent = (v: number) => `${Math.round(v * 100)}%`;

function Volume({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  disabled: boolean;
  onChange: (value: number) => void;
}) {
  return (
    <div className={styles.volume}>
      <span>{label}</span>
      <Slider
        thumbLabel={label}
        thumbValueText={percent}
        min={0}
        max={1}
        step={0.05}
        value={value}
        label={null}
        onChange={onChange}
        disabled={disabled}
      />
      <span className={styles.percent}>{value === 0 ? 'Off' : percent(value)}</span>
    </div>
  );
}

export function SettingsModal({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const { session } = useGame();
  const s = useSessionView().save.settings;
  const [confirmReset, setConfirmReset] = useState(false);
  const set = (patch: Partial<Settings>) => session.updateSettings(patch);
  const close = () => {
    setConfirmReset(false);
    onClose();
  };

  return (
    <Modal
      opened={opened}
      onClose={close}
      title="Settings"
      size={510}
      centered
      closeButtonProps={{ 'aria-label': 'Close settings' }}
      classNames={modal}
    >
      <Stack gap="sm">
        <Group justify="space-between">
          <span className="eyebrow">Sound</span>
          <Switch
            label="Mute all sound"
            checked={s.muted}
            onChange={(e) => set({ muted: e.currentTarget.checked })}
          />
        </Group>
        <Volume
          label="Master volume"
          value={s.volume}
          disabled={s.muted}
          onChange={(volume) => set({ volume })}
        />
        <Volume
          label="Menu music"
          value={s.musicVolume}
          disabled={s.muted}
          onChange={(musicVolume) => set({ musicVolume })}
        />
        <Switch
          label="Hover and click sounds"
          checked={s.uiSounds}
          onChange={(e) => set({ uiSounds: e.currentTarget.checked })}
        />
        <span className={`eyebrow ${styles.divider}`}>Controls</span>
        <Switch
          label="Show keyboard shortcuts"
          checked={s.showShortcuts}
          onChange={(e) => set({ showShortcuts: e.currentTarget.checked })}
        />
        <Switch
          label="Show the fold guide in practice"
          checked={s.showGuide}
          onChange={(e) => set({ showGuide: e.currentTarget.checked })}
        />
        <Switch
          label="Invert mouse wheel for lifting"
          checked={s.invertWheel}
          onChange={(e) => set({ invertWheel: e.currentTarget.checked })}
        />
        <span className={`eyebrow ${styles.divider}`}>Display</span>
        <div className={styles.row}>
          <span>Reduced motion</span>
          <SegmentedControl
            aria-label="Reduced motion"
            value={s.reducedMotion}
            onChange={(v) => set({ reducedMotion: v as Settings['reducedMotion'] })}
            data={[
              { value: 'system', label: 'Follow system' },
              { value: 'on', label: 'On' },
              { value: 'off', label: 'Off' },
            ]}
          />
        </div>
        <div className={styles.row}>
          <span>Simulation quality</span>
          <SegmentedControl
            aria-label="Simulation quality"
            value={s.quality}
            onChange={(v) => set({ quality: v as Settings['quality'] })}
            data={[
              { value: 'performance', label: 'Fast' },
              { value: 'balanced', label: 'Balanced' },
              { value: 'quality', label: 'Precise' },
            ]}
          />
        </div>
        <p className={styles.note}>
          Quality changes apply to the next garment. Precise needs a strong GPU.
        </p>
        <div className={styles.row}>
          <span>Texture detail</span>
          <SegmentedControl
            aria-label="Texture detail"
            value={s.textures}
            onChange={(v) => set({ textures: v as Settings['textures'] })}
            data={[
              { value: 'low', label: 'Low' },
              { value: 'high', label: 'High' },
            ]}
          />
        </div>
        <Group className={styles.divider} justify="space-between">
          {confirmReset ? (
            <>
              <span>Erase all medals and bests?</span>
              <Group gap="xs">
                <Button
                  className={styles.danger}
                  onClick={() => {
                    session.resetProgress();
                    setConfirmReset(false);
                  }}
                >
                  Erase
                </Button>
                <Button onClick={() => setConfirmReset(false)}>Cancel</Button>
              </Group>
            </>
          ) : (
            <>
              <Button
                variant="quiet"
                className={styles.danger}
                onClick={() => setConfirmReset(true)}
              >
                Reset progress…
              </Button>
              <Group gap="xs">
                <Button
                  variant="quiet"
                  icon={<Icon name="code" />}
                  onClick={() => window.open(REPO_URL, '_blank', 'noopener,noreferrer')}
                >
                  GitHub
                </Button>
                <Button variant="primary" keyHint="Esc" onClick={close}>
                  Done
                </Button>
              </Group>
            </>
          )}
        </Group>
      </Stack>
    </Modal>
  );
}
