export interface Edition {
  id: string;
  year: number;
  title: string;
  subtitle: string;
  dates: string;
  active: boolean;
  countries: string[];
  summary: string;
}

export const EDITIONS: Edition[] = [
  {
    id: 'liberation-trail-2027',
    year: 2027,
    title: 'The Liberation Trail',
    subtitle: 'Prague → Benelux → Hamburg → Prague',
    dates: 'Apr 2027',
    active: true,
    countries: ['CZ', 'DE', 'LU', 'BE', 'NL'],
    summary:
      'In 1944–45, the Allies fought their way from the Ardennes to northern Germany. In April 2027, we’re driving the same route from Prague.',
  },
  {
    id: 'transalpine-2026',
    year: 2026,
    title: 'Transalpine Edition',
    subtitle: 'Prague → Alps → Italy → Monaco → France → Switzerland → Germany → Prague',
    dates: '18–26 Jul 2026',
    active: false,
    countries: ['CZ', 'AT', 'IT', 'MC', 'FR', 'CH', 'DE'],
    summary:
      'The second Cicerone Rallye takes the Grand Tour across the Alps, through the Italian automotive heartland, along the Riviera, and back north through Geneva and Stuttgart.',
  },
  {
    id: 'gumbalkan-2025',
    year: 2025,
    title: 'Gumbalkan 2025',
    subtitle: 'Poland → Lithuania → Latvia',
    dates: 'Jul 2025',
    active: false,
    countries: ['PL', 'LT', 'LV'],
    summary:
      'The road trip rally organized by Gumbalkan that inspired us to do something smaller on our own terms.',
  },
];
