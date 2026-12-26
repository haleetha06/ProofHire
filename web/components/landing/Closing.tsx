'use client';
import Link from 'next/link';
import { motion } from 'motion/react';
import { ArrowRight, Clock, FileCheck2, HeartHandshake, Save } from 'lucide-react';
import { EASE, Eyebrow, Reveal, SectionTitle } from './primitives';

const FOR_CANDIDATES = [
  { icon: FileCheck2, title: 'Real work, no trick questions', body: 'A short task from the actual job. Show what you can do, not how well you interview.' },
  { icon: Clock, title: 'A fair clock', body: 'The server keeps time, instructions appear only when you start, and everyone gets the same window.' },
  { icon: Save, title: 'Your work is safe', body: 'Drafts save every 30 seconds and whenever you leave the page. If time runs out, your last saved draft is submitted for you.' },
  { icon: HeartHandshake, title: 'Judged by a person', body: 'The AI only reads your answer, never your name. A human reviews it and makes the decision.' },
];

export function Candidates() {
  return (
    <section id="candidates" className="relative scroll-mt-20 border-y border-paper/8 bg-paper text-ink">
      <div className="mx-auto max-w-6xl px-6 py-28">
        <Reveal className="max-w-3xl">
          <p className="mb-4 font-mono text-[11px] uppercase tracking-[0.22em] text-ink/50">For candidates</p>
          <h2 className="font-display text-4xl leading-[1.05] tracking-tight sm:text-5xl md:text-6xl">
            A hiring process that&apos;s <em>fair to you</em>, too.
          </h2>
        </Reveal>
        <div className="mt-14 grid gap-px overflow-hidden rounded-3xl bg-ink/10 sm:grid-cols-2">
          {FOR_CANDIDATES.map((c, i) => (
            <div key={c.title} className="bg-paper p-8">
              <Reveal delay={i * 0.06}>
                <c.icon className="size-5 text-ink/70" />
                <h3 className="mt-5 text-lg font-medium">{c.title}</h3>
                <p className="mt-2 leading-relaxed text-ink/65">{c.body}</p>
              </Reveal>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

export function FinalCta() {
  return (
    <section className="relative overflow-hidden px-6 py-32">
      <motion.div
        aria-hidden
        className="pointer-events-none absolute left-1/2 top-1/2 h-[420px] w-[720px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-bronze/20 blur-[120px]"
        animate={{ opacity: [0.5, 0.9, 0.5] }}
        transition={{ duration: 8, repeat: Infinity, ease: 'easeInOut' }}
      />
      <Reveal className="relative mx-auto max-w-3xl text-center">
        <Eyebrow className="text-center">Start in minutes</Eyebrow>
        <SectionTitle className="md:text-7xl">
          Your next hire has already <em className="text-sand">done the work</em>.
        </SectionTitle>
        <p className="mx-auto mt-6 max-w-xl text-lg leading-relaxed text-paper/55">
          Describe the role, approve the task, send the link. Then decide from evidence.
        </p>
        <motion.div whileHover={{ scale: 1.03 }} whileTap={{ scale: 0.98 }} transition={{ duration: 0.2, ease: EASE }} className="mt-10 inline-block">
          <Link
            href="/login"
            className="group inline-flex items-center gap-2 rounded-full bg-bronze px-8 py-4 text-lg font-medium text-ink shadow-[0_0_60px_-10px] shadow-bronze/70 transition-colors hover:bg-sand"
          >
            Create your first assessment
            <ArrowRight className="size-5 transition-transform group-hover:translate-x-1" />
          </Link>
        </motion.div>
      </Reveal>
    </section>
  );
}

export function Footer() {
  return (
    <footer className="border-t border-paper/8">
      <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-4 px-6 py-10 text-sm text-paper/45 sm:flex-row sm:items-center">
        <p className="font-display text-xl text-paper">Proof<span className="italic text-bronze">Hire</span></p>
        <p>AI-assisted work-sample hiring. AI proposes, people decide.</p>
        <div className="flex gap-6">
          <a href="#how" className="hover:text-paper">How it works</a>
          <a href="#fairness" className="hover:text-paper">Fairness</a>
          <Link href="/login" className="hover:text-paper">Log in</Link>
        </div>
      </div>
    </footer>
  );
}
