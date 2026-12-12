import { Alert, Badge, Button, Group, Paper, Progress, Stack, Text, Title } from '@mantine/core';
import { METRIC_LABELS, WEIGHTS, type MetricKey } from '../../domain/scoring/types';
import { MedalBadge } from '../components/MedalBadge';
import { formatTime, REASON_TEXT } from '../format';
import { useGame, useSessionView } from '../GameContext';

const STEP_ICON = { done: '✓', incomplete: '○', reversed: '⇅' } as const;

export function Results({ onMenu }: { onMenu: () => void }) {
  const { session } = useGame();
  const view = useSessionView();
  const r = view.result;
  if (!r) return null;
  const next = session.nextLevelId();
  const canContinue = view.mode === 'practice' || !r.valid;
  const time =
    view.startedAt !== null && view.finishedAt !== null ? view.finishedAt - view.startedAt : 0;
  const metrics = Object.keys(WEIGHTS) as MetricKey[];

  return (
    <Paper
      className="glass menu-panel"
      p="lg"
      role="dialog"
      aria-modal="false"
      aria-labelledby="results-title"
      data-testid="results"
    >
      <Stack gap="sm">
        <Group justify="space-between" align="flex-start">
          <div>
            <Title order={2} id="results-title">
              {!r.valid ? 'Not scored' : r.medal === 'none' ? 'Keep practising' : 'Nicely folded!'}
            </Title>
            <Text size="sm" c="dimmed">
              {view.levelTitle} · {formatTime(time)}
              {r.profileName ? ` · ${r.profileName}` : ''}
            </Text>
          </div>
          <MedalBadge medal={r.medal} size="lg" />
        </Group>

        {r.valid && (
          <Group align="baseline" gap="lg">
            <Text fz={48} fw={900} lh={1} className="tabular" data-testid="quality">
              {r.quality}%
            </Text>
            <Stack gap={0}>
              <Text fw={800} className="tabular">
                {r.points} pts
              </Text>
              {view.newBest && (
                <Badge color="fern" variant="filled">
                  New personal best
                </Badge>
              )}
              {!view.newBest && view.best && view.mode === 'challenge' && (
                <Text size="xs" c="dimmed">
                  Best: {view.best.quality}%
                </Text>
              )}
            </Stack>
          </Group>
        )}

        {r.reasons.map((code) => (
          <Alert key={code} color={r.valid ? 'yellow' : 'red'} variant="light" p="xs">
            {REASON_TEXT[code]}
          </Alert>
        ))}

        {r.valid && (
          <Stack gap={6} aria-label="Score breakdown">
            {metrics.map((m) => (
              <div key={m}>
                <Group justify="space-between">
                  <Text size="sm">
                    {METRIC_LABELS[m]}{' '}
                    <Text span size="xs" c="dimmed">
                      ({Math.round(WEIGHTS[m] * 100)}%)
                    </Text>
                  </Text>
                  <Text size="sm" className="tabular">
                    {Math.round(r.metrics[m] * 100)}
                  </Text>
                </Group>
                <Progress value={r.metrics[m] * 100} size="sm" aria-label={METRIC_LABELS[m]} />
              </div>
            ))}
          </Stack>
        )}

        {r.steps.length > 0 && (
          <Stack gap={2}>
            {r.steps.map((s, i) => (
              <Text size="sm" key={i} c={s.status === 'done' ? 'dark' : 'orange.8'}>
                <span aria-hidden>{STEP_ICON[s.status]}</span> {s.label}
                {s.status === 'reversed'
                  ? ' (layers reversed)'
                  : s.status === 'incomplete'
                    ? ' (not finished)'
                    : ''}
              </Text>
            ))}
          </Stack>
        )}

        {r.tips.length > 0 && (
          <Stack gap={2}>
            <Text size="xs" fw={700} c="dimmed">
              TIPS
            </Text>
            {r.tips.map((t, i) => (
              <Text size="sm" key={i}>
                • {t.message}
              </Text>
            ))}
          </Stack>
        )}

        <Group mt="xs">
          <Button onClick={() => session.dispatch({ type: 'reset' })} data-autofocus>
            Try again
          </Button>
          {canContinue && (
            <Button variant="light" onClick={() => session.dispatch({ type: 'continue' })}>
              Keep folding
            </Button>
          )}
          {next && r.medal !== 'none' && view.mode === 'challenge' && (
            <Button
              variant="light"
              onClick={() => void session.start(next, 'challenge')}
              data-testid="next-level"
            >
              Next level
            </Button>
          )}
          <Button variant="subtle" onClick={onMenu}>
            Levels
          </Button>
        </Group>
      </Stack>
    </Paper>
  );
}
