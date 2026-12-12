import {
  ActionIcon,
  Badge,
  Button,
  Group,
  Kbd,
  Paper,
  Progress,
  Stack,
  Text,
  Tooltip,
} from '@mantine/core';
import { useEffect, useState } from 'react';
import { SETTLE } from '../../application/GameSession';
import { LIFT } from '../../engine/InputController';
import { formatTime } from '../format';
import { TargetPreview } from '../components/TargetPreview';
import { TutorialCard } from '../components/TutorialCard';
import { useGame, useHandView, useSessionView } from '../GameContext';

function Timer() {
  const { session } = useGame();
  const [ms, setMs] = useState(() => session.elapsedMs());
  useEffect(() => {
    const id = setInterval(() => setMs(session.elapsedMs()), 250);
    return () => clearInterval(id);
  }, [session]);
  return (
    <Text className="tabular" fw={700} aria-label="Elapsed time">
      {formatTime(ms)}
    </Text>
  );
}

export function Hud({
  onMenu,
  onSettings,
  onHelp,
}: {
  onMenu: () => void;
  onSettings: () => void;
  onHelp: () => void;
}) {
  const game = useGame();
  const { session } = game;
  const view = useSessionView();
  const hand = useHandView();
  const bundle = session.currentBundle();
  const [orbit, setOrbit] = useState(game.stage.orbiting);
  const settling = view.phase === 'settling';
  const target = bundle?.targets[0];

  const hint =
    view.phase === 'ready'
      ? 'Drag the cloth to start'
      : hand.hovering
        ? 'Click and drag to grab'
        : 'Right-click to pin';

  return (
    <>
      <div className="hud-top">
        <Paper className="glass" px="md" py="xs">
          <Group gap="md" wrap="nowrap">
            <Stack gap={0}>
              <Text fw={800} data-testid="hud-title">
                {view.levelTitle}
              </Text>
              <Text size="xs" c="dimmed">
                {view.garmentName}
                {view.best ? ` · best ${view.best.quality}%` : ''}
              </Text>
            </Stack>
            <Badge variant="light" color={view.mode === 'practice' ? 'blue' : 'fern'}>
              {view.mode === 'practice' ? 'Practice' : 'Challenge'}
            </Badge>
            <Timer />
          </Group>
        </Paper>
        <Group gap={6}>
          <Tooltip label={orbit ? 'Back to the fixed view (C)' : 'Look around (C)'}>
            <ActionIcon
              size="lg"
              variant={orbit ? 'filled' : 'light'}
              aria-label="Toggle camera orbit"
              aria-pressed={orbit}
              onClick={() => {
                game.toggleCamera();
                setOrbit(game.stage.orbiting);
              }}
            >
              <span aria-hidden>⟲</span>
            </ActionIcon>
          </Tooltip>
          <Tooltip label="How to play (H)">
            <ActionIcon size="lg" variant="light" aria-label="How to play" onClick={onHelp}>
              <span aria-hidden>?</span>
            </ActionIcon>
          </Tooltip>
          <Tooltip label="Settings">
            <ActionIcon size="lg" variant="light" aria-label="Settings" onClick={onSettings}>
              <span aria-hidden>⚙</span>
            </ActionIcon>
          </Tooltip>
          <Button variant="light" onClick={onMenu}>
            Menu
          </Button>
        </Group>
      </div>

      {bundle && target && (
        <Paper className="glass side-card" p="sm" aria-label="Fold goal">
          <Stack gap={6}>
            <Text size="xs" fw={700} c="dimmed">
              GOAL · {target.profileName.toUpperCase()}
            </Text>
            <TargetPreview bundle={bundle} size={target.steps.length > 2 ? 64 : 80} />
            {target.steps.map((s, i) => (
              <Text size="xs" key={i}>
                <b>
                  {i + 1}. {s.label}.
                </b>{' '}
                {s.hint}
              </Text>
            ))}
          </Stack>
        </Paper>
      )}

      <div className="hud-bottom">
        <Paper className="glass" px="md" py="xs">
          {settling ? (
            <Stack gap={4} w={280} role="status" aria-live="polite">
              <Text size="sm" fw={700}>
                Letting the cloth settle…
              </Text>
              <Progress
                value={Math.min(100, (view.settleElapsedMs / SETTLE.timeoutMs) * 100)}
                animated={!game.reducedMotion()}
              />
            </Stack>
          ) : (
            <Group gap="sm" wrap="nowrap">
              {hand.holding ? (
                <Stack gap={2} w={170} aria-live="polite">
                  <Text size="xs" c="dimmed">
                    Lift {(hand.lift * 100).toFixed(0)} cm · wheel or <Kbd size="xs">Q</Kbd>/
                    <Kbd size="xs">E</Kbd>
                  </Text>
                  <Progress
                    value={((hand.lift - LIFT.min) / (LIFT.max - LIFT.min)) * 100}
                    size="sm"
                    aria-label="Lift height"
                  />
                </Stack>
              ) : (
                <Text size="xs" c="dimmed" w={170}>
                  {hint}
                  {hand.pins > 0 ? ` · ${hand.pins} pin${hand.pins > 1 ? 's' : ''}` : ''}
                </Text>
              )}
              <Button variant="light" onClick={() => session.dispatch({ type: 'reset' })}>
                Reset{' '}
                <Kbd ml={6} size="xs">
                  R
                </Kbd>
              </Button>
              {view.mode === 'practice' && (
                <Button
                  variant="light"
                  disabled={!view.canUndo}
                  onClick={() => session.dispatch({ type: 'undo' })}
                >
                  Undo{' '}
                  <Kbd ml={6} size="xs">
                    U
                  </Kbd>
                </Button>
              )}
              <Button
                disabled={view.phase !== 'playing'}
                onClick={() => session.dispatch({ type: 'submit' })}
                data-testid="submit"
              >
                Submit{' '}
                <Kbd ml={6} size="xs">
                  Enter
                </Kbd>
              </Button>
            </Group>
          )}
        </Paper>
      </div>
      <TutorialCard />
    </>
  );
}
