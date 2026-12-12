import { createTheme, type MantineColorsTuple } from '@mantine/core';

const linen: MantineColorsTuple = [
  '#faf7f2',
  '#f1ebe1',
  '#e3d8c7',
  '#d4c3aa',
  '#c7b293',
  '#bfa784',
  '#bba27c',
  '#a48d69',
  '#937d5b',
  '#7f6b4b',
];
const fern: MantineColorsTuple = [
  '#ebf7f1',
  '#dcece4',
  '#b6d8c6',
  '#8dc3a7',
  '#6cb18c',
  '#56a67b',
  '#49a072',
  '#3a8b60',
  '#2f7d55',
  '#1f6c47',
];

export const theme = createTheme({
  primaryColor: 'fern',
  primaryShade: 8,
  colors: { linen, fern },
  fontFamily: "'Segoe UI', system-ui, -apple-system, 'Helvetica Neue', Arial, sans-serif",
  headings: { fontFamily: "'Segoe UI', system-ui, sans-serif", fontWeight: '800' },
  defaultRadius: 'md',
  black: '#2b2620',
  components: {
    Button: { defaultProps: { radius: 'xl' } },
    Paper: { defaultProps: { radius: 'lg' } },
  },
});
