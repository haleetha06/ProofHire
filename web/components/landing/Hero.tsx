'use client';
import Link from 'next/link';
import { Fragment, useState } from 'react';
import { motion, useMotionValueEvent, useScroll } from 'motion/react';
import { ArrowRight, Check, EyeOff } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Counter, EASE, StatusBadge } from './primitives';

export function Nav() {
  const { scrollY } = useScroll();
  const [scrolled, setScrolled] = useState(false);
  useMotionValueEvent(scrollY, 'change', (y) => setScrolled(y > 24));

  return (
    <header
      className={cn(
        'fixed inset-x-0 top-0 z-50 transition-all duration-500',
        scrolled ? 'border-b border-paper/10 bg-ink/90 backdrop-blur-xl' : 'border-b border-transparent',
      )}
    >
      <nav className="mx-auto flex h-16 max-w-6xl items-center justify-between px-6">
        <Link href="/" className="font-display text-2xl text-paper">
          Proof<span className="italic text-bronze">Hire</span>
        </Link>
        <div className="hidden items-center gap-8 text-sm text-paper/70 md:flex">
          <a href="#how" className="transition-colors hover:text-paper">How it works</a>
          <a href="#evidence" className="transition-colors hover:text-paper">Evidence</a>
          <a href="#fairness" className="transition-colors hover:text-paper">Fairness</a>
          <a href="#candidates" className="transition-colors hover:text-paper">For candidates</a>
        </div>
        <div className="flex items-center gap-2">
          <Link href="/login" className="rounded-full px-4 py-2 text-sm text-paper/80 transition-colors hover:text-paper">
            Log in
          </Link>
          <Link
            href="/login"
            className="rounded-full bg-bronze px-4 py-2 text-sm font-medium text-ink transition-colors hover:bg-sand"
          >
            Start hiring
          </Link>
        </div>
      </nav>
    </header>
  );
}

/** Hand-drawn style underline that draws itself under a word. */
function Underline({ delay }: { delay: number }) {
  return (
    <svg className="absolute -bottom-2 left-0 h-4 w-full overflow-visible sm:-bottom-3" viewBox="0 0 300 20" preserveAspectRatio="none" aria-hidden>
      <motion.path
        d="M4 14 C 60 4, 140 4, 200 10 S 280 16, 296 6"
        fill="none"
        stroke="var(--color-bronze)"
        strokeWidth="5"
        strokeLinecap="round"
        initial={{ pathLength: 0, opacity: 0 }}
        animate={{ pathLength: 1, opacity: 1 }}
        transition={{ duration: 1.1, ease: EASE, delay }}
      />
    </svg>
  );
}

const words = ['Hire', 'on', 'proof,', 'not', 'promises.'];

export function Hero() {
  return (
    <section className="relative overflow-hidden pt-32 pb-24 sm:pt-40">
      <Aurora />
      <div className="relative mx-auto grid max-w-6xl items-center gap-16 px-6 lg:grid-cols-[1.05fr_1fr]">
        <div>
          <motion.p
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, ease: EASE }}
            className="mb-6 inline-flex items-center gap-2 rounded-full border border-paper/10 bg-paper/5 px-3 py-1 text-xs text-paper/70"
          >
            <span className="size-1.5 rounded-full bg-sage" /> Work-sample hiring · AI that shows its work
          </motion.p>

          <h1 className="font-display text-6xl leading-[0.95] tracking-tight text-paper sm:text-7xl lg:text-[5.5rem]">
            {words.map((w, i) => (
              <Fragment key={w}>
                <motion.span
                  className={cn('mr-[0.22em] inline-block', i === 2 && 'relative italic text-sand')}
                  initial={{ opacity: 0, y: '0.4em', filter: 'blur(8px)' }}
                  animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                  transition={{ duration: 0.9, ease: EASE, delay: 0.15 + i * 0.09 }}
                >
                  {w === 'proof,' ? <>proof<span className="not-italic text-paper">,</span><Underline delay={0.9} /></> : w}
                </motion.span>
                {i === 2 && <br className="hidden sm:block" />}
              </Fragment>
            ))}
          </h1>

          <motion.p
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.8, ease: EASE, delay: 0.7 }}
            className="mt-8 max-w-xl text-lg leading-relaxed text-paper/65"
          >
            Candidates do a short, real piece of the job. AI scores it against your rubric, and{' '}
            <span className="text-paper">every score comes with a quote from their answer</span>. You read the evidence
            and make the call.
          </motion.p>

          <motion.div
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.8, ease: EASE, delay: 0.85 }}
            className="mt-10 flex flex-wrap items-center gap-3"
          >
            <Link
              href="/login"
              className="group inline-flex items-center gap-2 rounded-full bg-bronze px-6 py-3 font-medium text-ink shadow-[0_0_40px_-8px] shadow-bronze/60 transition-all hover:bg-sand hover:shadow-sand/70"
            >
              Create your first assessment
              <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
            </Link>
            <a href="#how" className="rounded-full border border-paper/15 px-6 py-3 text-paper/85 transition-colors hover:border-paper/40 hover:text-paper">
              See how it works
            </a>
          </motion.div>

          <motion.ul
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 1, delay: 1.2 }}
            className="mt-10 flex flex-wrap gap-x-6 gap-y-2 text-sm text-paper/50"
          >
            {['No CVs', 'No auto-rejections', 'Names hidden from the AI'].map((t) => (
              <li key={t} className="flex items-center gap-2"><Check className="size-3.5 text-sage" /> {t}</li>
            ))}
          </motion.ul>
        </div>

        <EvidenceCard />
      </div>
    </section>
  );
}

function Aurora() {
  return (
    <div className="pointer-events-none absolute inset-0" aria-hidden>
      <motion.div
        className="absolute -top-40 left-1/2 h-[560px] w-[900px] -translate-x-1/2 rounded-full bg-bronze/20 blur-[120px]"
        animate={{ opacity: [0.55, 0.85, 0.55], scale: [1, 1.08, 1] }}
        transition={{ duration: 12, repeat: Infinity, ease: 'easeInOut' }}
      />
      <motion.div
        className="absolute top-40 -right-40 h-[420px] w-[520px] rounded-full bg-sage/10 blur-[120px]"
        animate={{ x: [0, -60, 0], y: [0, 40, 0] }}
        transition={{ duration: 18, repeat: Infinity, ease: 'easeInOut' }}
      />
      {/* fine grain so the gradients don't band */}
      <div className="absolute inset-0 opacity-[0.035] [background-image:url('data:image/svg+xml;utf8,<svg xmlns=%22http://www.w3.org/2000/svg%22 width=%22120%22 height=%22120%22><filter id=%22n%22><feTurbulence type=%22fractalNoise%22 baseFrequency=%22.9%22 numOctaves=%222%22/></filter><rect width=%22100%25%22 height=%22100%25%22 filter=%22url(%23n)%22/></svg>')]" />
      <div className="absolute inset-x-0 bottom-0 h-40 bg-gradient-to-b from-transparent to-ink" />
    </div>
  );
}

/** Evidence highlighter: a sand-coloured marker stroke sweeps across the phrase. */
function Mark({ children, delay, tone = 'sand' }: { children: React.ReactNode; delay: number; tone?: 'sand' | 'sage' }) {
  return (
    <motion.mark
      className={cn(
        '-mx-0.5 rounded-[3px] bg-no-repeat px-0.5 text-paper',
        tone === 'sand'
          ? '[background-image:linear-gradient(transparent_10%,rgb(201_183_156/0.32)_10%,rgb(201_183_156/0.32)_92%,transparent_92%)]'
          : '[background-image:linear-gradient(transparent_10%,rgb(127_168_138/0.32)_10%,rgb(127_168_138/0.32)_92%,transparent_92%)]',
      )}
      style={{ backgroundColor: 'transparent' }}
      initial={{ backgroundSize: '0% 100%' }}
      animate={{ backgroundSize: '100% 100%' }}
      transition={{ duration: 0.7, ease: EASE, delay }}
    >
      {children}
    </motion.mark>
  );
}

const CRITERIA = [
  { name: 'Technical approach', weight: 40, score: 5, quote: 'token bucket per API key', delay: 1.6 },
  { name: 'Trade-off reasoning', weight: 30, score: 4, quote: 'lets clients burst at the boundary', delay: 2.2 },
  { name: 'Testing & quality', weight: 30, score: 4, quote: 'load-test at 2× peak', delay: 2.8 },
];

function EvidenceCard() {
  return (
    <motion.div
      initial={{ opacity: 0, y: 40, rotate: 1.5 }}
      animate={{ opacity: 1, y: 0, rotate: 0 }}
      transition={{ duration: 1.1, ease: EASE, delay: 0.4 }}
      className="relative"
    >
      <div className="absolute -inset-px rounded-[28px] bg-gradient-to-b from-paper/20 via-paper/5 to-transparent" aria-hidden />
      <div className="relative rounded-[28px] bg-ink-2/90 p-6 shadow-2xl shadow-black/40 backdrop-blur sm:p-7">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="grid size-9 place-items-center rounded-full bg-ink-3 text-paper/60"><EyeOff className="size-4" /></div>
            <div>
              <p className="text-sm font-medium text-paper">Candidate 7f3a2c</p>
              <p className="text-xs text-paper/45">Rate limiter for a public API · 45 min</p>
            </div>
          </div>
          <motion.div initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: 3.4, duration: 0.5, ease: EASE }}>
            <StatusBadge status="verified">Evidence verified</StatusBadge>
          </motion.div>
        </div>

        <div className="mt-5 rounded-2xl border border-paper/8 bg-ink/60 p-4 text-[15px] leading-relaxed text-paper/70">
          I&apos;d use a <Mark delay={1.6}>token bucket per API key</Mark>, stored in Redis so every instance shares state.
          A fixed window is simpler, but it <Mark delay={2.2}>lets clients burst at the boundary</Mark>, so the bucket is worth
          the extra code. Before rollout I&apos;d <Mark delay={2.8}>load-test at 2× peak</Mark> and alert on spikes in 429s.
        </div>

        <ul className="mt-5 space-y-3">
          {CRITERIA.map((c) => (
            <li key={c.name} className="flex items-center gap-4">
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="truncate text-sm text-paper">{c.name}</span>
                  <span className="text-xs text-paper/40">weight {c.weight}</span>
                </div>
                <motion.p
                  className="truncate text-xs italic text-sand/80"
                  initial={{ opacity: 0, x: -8 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: c.delay + 0.35, duration: 0.5, ease: EASE }}
                >
                  &ldquo;{c.quote}&rdquo;
                </motion.p>
              </div>
              <div className="flex gap-1" aria-label={`${c.score} out of 5`}>
                {[1, 2, 3, 4, 5].map((n) => (
                  <motion.span
                    key={n}
                    className={cn('h-5 w-1.5 rounded-full', n <= c.score ? 'bg-bronze' : 'bg-paper/10')}
                    initial={{ scaleY: 0.2, opacity: 0.3 }}
                    animate={{ scaleY: 1, opacity: 1 }}
                    transition={{ delay: c.delay + 0.3 + n * 0.06, duration: 0.4, ease: EASE }}
                  />
                ))}
              </div>
            </li>
          ))}
        </ul>

        <div className="mt-6 flex items-end justify-between border-t border-paper/8 pt-5">
          <div>
            <p className="text-xs uppercase tracking-wider text-paper/40">Proposed score</p>
            <p className="font-display text-5xl text-paper">
              <Counter value={4.4} decimals={1} duration={3.4} /><span className="text-2xl text-paper/35"> / 5</span>
            </p>
          </div>
          <p className="max-w-[11rem] text-right text-xs leading-relaxed text-paper/45">
            A proposal, not a verdict. You review, override and decide.
          </p>
        </div>
      </div>
    </motion.div>
  );
}
