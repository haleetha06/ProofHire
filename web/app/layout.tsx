import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'ProofHire',
  description: 'AI-assisted work-sample hiring',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <main className="container">{children}</main>
      </body>
    </html>
  );
}
