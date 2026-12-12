/**
 * Mantine theme, aligned with the care-label tokens in styles.css. Mantine only supplies the
 * dialogs and form controls (Settings, How to play); everything else is our own components.
 */
import { createTheme, type MantineColorsTuple } from '@mantine/core';

/** Navy ink scale; shade 8 is the brand ink (#1b2a4a). */
const ink: MantineColorsTuple = [
  '#eef1f7',
  '#dce2ee',
  '#b6c2da',
  '#8ea1c5',
  '#6c84b3',
  '#5671a8',
  '#4a67a4',
  '#3b5690',
  '#1b2a4a',
  '#12203d',
];

/** Stitch accent scale; shade 6 is the accent (#e0562b), shade 8 the text-safe shade. */
const stitch: MantineColorsTuple = [
  '#fdf0eb',
  '#fbe4db',
  '#f6c3ae',
  '#f0a080',
  '#ea8159',
  '#e66b40',
  '#e0562b',
  '#c94a22',
  '#b8401c',
  '#8f3014',
];

export const theme = createTheme({
  primaryColor: 'ink',
  primaryShade: 8,
  colors: { ink, stitch },
  black: '#1b2a4a',
  fontFamily: "'Atkinson Hyperlegible', system-ui, sans-serif",
  fontFamilyMonospace: "'IBM Plex Mono', ui-monospace, monospace",
  headings: {
    fontFamily: "'Bricolage Grotesque Variable', system-ui, sans-serif",
    fontWeight: '800',
  },
  defaultRadius: 'md',
  focusRing: 'auto',
  components: {
    Modal: {
      defaultProps: { radius: 'sm', centered: true, overlayProps: { backgroundOpacity: 0.55 } },
    },
  },
});
