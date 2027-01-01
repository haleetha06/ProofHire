import type { Metadata } from 'next';
import './globals.css';
import { Geist, Instrument_Serif } from 'next/font/google';
import { cn } from '@/lib/utils';

const geist = Geist({ subsets: ['latin'], variable: '--font-sans' });
// Display serif for headlines: the "case file" voice of the brand.
const serif = Instrument_Serif({ subsets: ['latin'], weight: '400', style: ['normal', 'italic'], variable: '--font-instrument' });

export const metadata: Metadata = {
  title: 'ProofHire: hire on proof, not promises',
  description:
    'Candidates do a real work sample. AI scores it against your rubric, and every score is backed by a quote from their answer. You make every decision.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={cn('font-sans', geist.variable, serif.variable)}>
      <body>{children}</body>
    </html>
  );
}
