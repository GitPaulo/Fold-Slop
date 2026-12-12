import {
  Badge,
  Button,
  Card,
  Group,
  Paper,
  ScrollArea,
  Stack,
  Text,
  Title,
  UnstyledButton,
} from '@mantine/core';
import type { LevelDef, PlayMode } from '../../domain/progression/levels';
import { TIER_ORDER } from '../../domain/progression/levels';
import type { Tier } from '../../domain/scoring/types';
import { MedalBadge } from '../components/MedalBadge';
import { useGame, useSessionView } from '../GameContext';

const TIER_LABEL: Record<Tier, string> = {
  tutorial: 'Getting started',
  everyday: 'Everyday',
  advanced: 'Advanced',
};

export function LevelSelect({ mode, onBack }: { mode: PlayMode; onBack: () => void }) {
  const { session, content } = useGame();
  const view = useSessionView();
  const levels = session.levels();
  const byTier = new Map<Tier, LevelDef[]>();
  for (const l of levels) {
    const tier = content.garments.get(l.garmentId)?.tier ?? 'everyday';
    byTier.set(tier, [...(byTier.get(tier) ?? []), l]);
  }
  const titleOf = (id: string) => levels.find((l) => l.id === id)?.title ?? id;
  return (
    <Paper className="glass menu-panel" p="lg" aria-label="Choose a level">
      <Stack gap="sm">
        <Group justify="space-between">
          <Title order={2}>{mode === 'challenge' ? 'Choose a level' : 'Practice'}</Title>
          <Button variant="subtle" onClick={onBack}>
            Back
          </Button>
        </Group>
        {mode === 'practice' && (
          <Text size="sm" c="dimmed">
            Every garment is open. Undo and the fold guide are on; scores are not saved.
          </Text>
        )}
        <ScrollArea.Autosize mah="62vh" offsetScrollbars>
          <Stack gap="md">
            {TIER_ORDER.filter((t) => byTier.has(t)).map((tier) => (
              <Stack key={tier} gap={6}>
                <Text fw={800} size="sm" tt="uppercase" c="dimmed">
                  {TIER_LABEL[tier]}
                </Text>
                {byTier.get(tier)!.map((l) => {
                  const locked = mode === 'challenge' && !session.isUnlocked(l.id);
                  const best = view.save.bests[l.id];
                  const garment = content.garments.get(l.garmentId);
                  return (
                    <UnstyledButton
                      key={l.id}
                      disabled={locked}
                      onClick={() => void session.start(l.id, mode)}
                      aria-label={`${l.title}${locked ? ' (locked)' : ''}`}
                      data-testid={`level-${l.id}`}
                    >
                      <Card
                        withBorder
                        padding="sm"
                        style={{
                          opacity: locked ? 0.55 : 1,
                          cursor: locked ? 'not-allowed' : 'pointer',
                        }}
                      >
                        <Group justify="space-between" wrap="nowrap" align="flex-start">
                          <Stack gap={2}>
                            <Text fw={700}>{l.title}</Text>
                            <Text size="xs" c="dimmed">
                              {garment?.name} · {l.blurb}
                            </Text>
                            {locked && (
                              <Text size="xs" c="dimmed">
                                🔒 Earn a medal on {l.requires.map(titleOf).join(', ')} to unlock
                              </Text>
                            )}
                          </Stack>
                          {mode === 'challenge' && best && (
                            <Stack gap={2} align="flex-end">
                              <MedalBadge medal={best.medal} size="xs" />
                              <Badge variant="transparent" size="xs" className="tabular">
                                {best.quality}% · {best.points} pts
                              </Badge>
                            </Stack>
                          )}
                        </Group>
                      </Card>
                    </UnstyledButton>
                  );
                })}
              </Stack>
            ))}
          </Stack>
        </ScrollArea.Autosize>
      </Stack>
    </Paper>
  );
}
