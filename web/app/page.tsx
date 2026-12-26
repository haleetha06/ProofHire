'use client';
// Public landing page. The product screens live under app/(app)/ (login, jobs, candidate test).
import { MotionConfig } from 'motion/react';
import { Hero, Nav } from '@/components/landing/Hero';
import { HowItWorks, Problem } from '@/components/landing/Story';
import { AntiCheat, EvidenceDemo } from '@/components/landing/Evidence';
import { Fairness } from '@/components/landing/Fairness';
import { Candidates, FinalCta, Footer } from '@/components/landing/Closing';

export default function LandingPage() {
  return (
    // reducedMotion="user": people who turn off animations in their OS get instant transitions instead.
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen bg-ink text-paper antialiased selection:bg-sand/40 selection:text-paper">
        <Nav />
        <main>
          <Hero />
          <Problem />
          <HowItWorks />
          <EvidenceDemo />
          <AntiCheat />
          <Fairness />
          <Candidates />
          <FinalCta />
        </main>
        <Footer />
      </div>
    </MotionConfig>
  );
}
