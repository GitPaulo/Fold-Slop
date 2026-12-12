import { Button, Group, Modal, SegmentedControl, Slider, Stack, Switch, Text } from '@mantine/core';
import { useState } from 'react';
import type { Settings } from '../../application/ports';
import { useGame, useSessionView } from '../GameContext';

export function SettingsModal({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const { session } = useGame();
  const s = useSessionView().save.settings;
  const [confirmReset, setConfirmReset] = useState(false);
  const set = (patch: Partial<Settings>) => session.updateSettings(patch);
  return (
    <Modal opened={opened} onClose={onClose} title="Settings" centered>
      <Stack gap="md">
        <div>
          <Text size="sm" fw={600} mb={4} id="volume-label">
            Sound volume
          </Text>
          <Slider
            aria-labelledby="volume-label"
            min={0}
            max={1}
            step={0.05}
            value={s.volume}
            label={(v) => `${Math.round(v * 100)}%`}
            onChange={(volume) => set({ volume })}
            disabled={s.muted}
          />
        </div>
        <Switch
          label="Mute all sound"
          checked={s.muted}
          onChange={(e) => set({ muted: e.currentTarget.checked })}
        />
        <div>
          <Text size="sm" fw={600} mb={4}>
            Reduced motion
          </Text>
          <SegmentedControl
            fullWidth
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
        <div>
          <Text size="sm" fw={600} mb={4}>
            Simulation quality
          </Text>
          <SegmentedControl
            fullWidth
            aria-label="Simulation quality"
            value={s.quality}
            onChange={(v) => set({ quality: v as Settings['quality'] })}
            data={[
              { value: 'performance', label: 'Fast' },
              { value: 'balanced', label: 'Balanced' },
              { value: 'quality', label: 'Precise' },
            ]}
          />
          <Text size="xs" c="dimmed" mt={4}>
            Takes effect when the next garment is laid out. “Precise” needs a strong GPU.
          </Text>
        </div>
        <Group justify="space-between" mt="sm">
          {confirmReset ? (
            <Group gap="xs">
              <Text size="sm">Erase all medals and bests?</Text>
              <Button
                color="red"
                size="xs"
                onClick={() => {
                  session.resetProgress();
                  setConfirmReset(false);
                }}
              >
                Erase
              </Button>
              <Button size="xs" variant="subtle" onClick={() => setConfirmReset(false)}>
                Cancel
              </Button>
            </Group>
          ) : (
            <Button variant="subtle" color="red" size="xs" onClick={() => setConfirmReset(true)}>
              Reset progress…
            </Button>
          )}
          <Button onClick={onClose}>Done</Button>
        </Group>
      </Stack>
    </Modal>
  );
}
