import { Badge } from '@mantine/core';
import type { Medal } from '../../domain/scoring/types';

const MEDAL_STYLE: Record<Medal, { label: string; color: string; emoji: string }> = {
  none: { label: 'No medal', color: 'gray', emoji: '·' },
  bronze: { label: 'Bronze', color: 'orange', emoji: '🥉' },
  silver: { label: 'Silver', color: 'gray', emoji: '🥈' },
  gold: { label: 'Gold', color: 'yellow', emoji: '🥇' },
  perfect: { label: 'Perfect', color: 'grape', emoji: '✨' },
};

export function MedalBadge({
  medal,
  size = 'sm',
}: {
  medal: Medal;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
}) {
  const m = MEDAL_STYLE[medal];
  return (
    <Badge
      color={m.color}
      variant={medal === 'none' ? 'outline' : 'light'}
      size={size}
      aria-label={`Medal: ${m.label}`}
    >
      <span aria-hidden>{m.emoji}</span> {m.label}
    </Badge>
  );
}
