'use client';
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, LayoutGroup, motion, useInView } from 'motion/react';
import { ArrowRight, Check, Clock, EyeOff, Eye, Gavel, Scale, UserX } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Counter, EASE, Eyebrow, Reveal, SectionTitle, StatusBadge } from './primitives';

function Tile({ className, children, delay = 0 }: { className?: string; children: React.ReactNode; delay?: number }) {
  return (
    <Reveal
      delay={delay}
      className={cn('group relative overflow-hidden rounded-3xl border border-paper/8 bg-ink-2/60 p-7 transition-colors hover:border-paper/20', className)}
    >
      {children}
    </Reveal>
  );
}

function TileTitle({ icon: Icon, title, body }: { icon: typeof Eye; title: string; body: string }) {
  return (
    <div>
      <Icon className="size-5 text-bronze" />
      <h3 className="mt-4 text-lg font-medium text-paper">{title}</h3>
      <p className="mt-1.5 text-[15px] leading-relaxed text-paper/55">{body}</p>
    </div>
  );
}

/** Segmented toggle with a sliding pill, driving an animated number (the "stats toggle" micro-interaction). */
function ScoreToggle() {
  const [mode, setMode] = useState<'ai' | 'you'>('ai');
  const value = mode === 'ai' ? 3.6 : 4.2; // Trade-offs (weight 30) 3 -> 5 adds 0.6
  return (
    <div className="mt-8">
      <LayoutGroup id="score-toggle">
        <div className="inline-flex rounded-full bg-ink p-1 ring-1 ring-paper/10" role="tablist" aria-label="Score view">
          {(['ai', 'you'] as const).map((m) => (
            <button
              key={m}
              role="tab"
              aria-selected={mode === m}
              onClick={() => setMode(m)}
              className={cn('relative rounded-full px-4 py-1.5 text-sm transition-colors', mode === m ? 'text-ink' : 'text-paper/60 hover:text-paper')}
            >
              {mode === m && (
                <motion.span layoutId="pill" className="absolute inset-0 rounded-full bg-bronze" transition={{ type: 'spring', stiffness: 400, damping: 32 }} />
              )}
              <span className="relative">{m === 'ai' ? 'AI proposal' : 'After your review'}</span>
            </button>
          ))}
        </div>
      </LayoutGroup>
      <div className="mt-6 flex items-end gap-4">
        <p className="font-display text-7xl leading-none text-paper">
          <Counter value={value} decimals={1} duration={0.9} />
        </p>
        <div className="pb-2">
          <AnimatePresence mode="wait">
            <motion.p
              key={mode}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.3, ease: EASE }}
              className="max-w-[15rem] text-sm text-paper/55"
            >
              {mode === 'ai'
                ? 'The AI’s proposal, built only from verified quotes.'
                : <>Trade-offs: <span className="text-paper">3 → 5</span>. &ldquo;Explained this well in the follow-up call.&rdquo;</>}
            </motion.p>
          </AnimatePresence>
        </div>
      </div>
      <p className="mt-4 text-xs text-paper/40">Every override needs a written reason, and the AI&apos;s original score is kept.</p>
    </div>
  );
}

const PEOPLE = [
  { id: 'Candidate 7f3a2c', name: 'Amara Okafor', score: 4.4 },
  { id: 'Candidate 19be04', name: 'Lucas Romero', score: 4.1 },
  { id: 'Candidate c2d871', name: 'Mei Tanaka', score: 3.8 },
];

function BlindReview() {
  const [show, setShow] = useState(false);
  return (
    <div className="mt-8">
      <ul className="space-y-2">
        {PEOPLE.map((p, i) => (
          <li key={p.id} className="flex items-center gap-3 rounded-xl bg-ink/60 px-4 py-3">
            <span className="font-mono text-xs text-paper/35">#{i + 1}</span>
            <span className="relative flex-1 text-sm">
              <motion.span
                className="block text-paper"
                animate={{ filter: show ? 'blur(0px)' : 'blur(6px)', opacity: show ? 1 : 0.6 }}
                transition={{ duration: 0.5, ease: EASE, delay: i * 0.06 }}
              >
                {show ? p.name : p.id}
              </motion.span>
            </span>
            <span className="font-display text-xl text-paper">{p.score.toFixed(1)}</span>
          </li>
        ))}
      </ul>
      <button
        onClick={() => setShow((s) => !s)}
        className="mt-4 inline-flex items-center gap-2 rounded-full border border-paper/15 px-4 py-2 text-sm text-paper/75 transition-colors hover:border-paper/35 hover:text-paper"
      >
        {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
        {show ? 'Hide names again' : 'Reveal names after scoring'}
      </button>
    </div>
  );
}

/** Loops: the clock runs out, and the draft is submitted anyway. */
function NoLostWork() {
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { margin: '-60px' });
  const [secs, setSecs] = useState(5);
  useEffect(() => {
    if (!inView) return;
    const t = setInterval(() => setSecs((s) => (s <= -3 ? 5 : s - 1)), 900);
    return () => clearInterval(t);
  }, [inView]);
  const over = secs <= 0;
  return (
    <div ref={ref} className="mt-8 flex items-center justify-between rounded-xl bg-ink/60 px-4 py-3">
      <span className={cn('font-mono text-2xl tabular-nums transition-colors', over ? 'text-paper/30' : 'text-paper')}>
        00:0{Math.max(0, secs)}
      </span>
      <AnimatePresence mode="wait">
        {over ? (
          <motion.span key="saved" initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }}>
            <StatusBadge status="verified">Draft submitted for them</StatusBadge>
          </motion.span>
        ) : (
          <motion.span key="typing" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="text-xs text-paper/40">
            autosaved
          </motion.span>
        )}
      </AnimatePresence>
    </div>
  );
}

function Decide() {
  const [pick, setPick] = useState<'Advance' | 'Hold' | 'Reject' | null>(null);
  return (
    <div className="mt-8 flex flex-wrap gap-2">
      {(['Advance', 'Hold', 'Reject'] as const).map((d) => (
        <button
          key={d}
          onClick={() => setPick(d)}
          className={cn(
            'rounded-full px-4 py-2 text-sm ring-1 ring-inset transition-all',
            pick === d
              ? d === 'Advance' ? 'bg-sage text-ink ring-sage' : d === 'Hold' ? 'bg-ochre text-ink ring-ochre' : 'bg-brick text-ink ring-brick'
              : 'text-paper/70 ring-paper/15 hover:ring-paper/40',
          )}
        >
          {d}
        </button>
      ))}
      <p className="mt-2 w-full text-xs text-paper/40">
        {pick ? `${pick}: set by you, with a timestamp.` : 'These buttons only exist for people. The AI has no access to them.'}
      </p>
    </div>
  );
}

export function Fairness() {
  return (
    <section id="fairness" className="relative mx-auto max-w-6xl scroll-mt-20 px-6 py-28">
      <Reveal className="max-w-3xl">
        <Eyebrow>Fair by design</Eyebrow>
        <SectionTitle>The AI does the first read. <em className="text-sand">You</em> do the judging.</SectionTitle>
      </Reveal>

      <div className="mt-14 grid gap-4 md:grid-cols-2 lg:grid-cols-12">
        <Tile className="md:col-span-1 lg:col-span-6">
          <TileTitle icon={Scale} title="Your call, on the record" body="See exactly what the AI proposed and what you changed. Nothing about a candidate is decided silently." />
          <ScoreToggle />
        </Tile>
        <Tile className="md:col-span-1 lg:col-span-6" delay={0.05}>
          <TileTitle icon={EyeOff} title="Blind review by default" body="Names stay hidden while you score, so you judge the work first." />
          <BlindReview />
        </Tile>
        <Tile className="lg:col-span-3" delay={0}>
          <TileTitle icon={UserX} title="The AI never sees who they are" body="Only the answer text is graded. No name, no email, no photo, no CV." />
          <div className="mt-8 flex flex-wrap items-center gap-2 text-sm">
            <span className="rounded-lg bg-ink/60 px-3 py-2 text-paper/40 line-through decoration-brick/70">name · email</span>
            <span className="rounded-lg bg-paper px-3 py-2 text-ink">answer text</span>
            <ArrowRight className="size-4 text-paper/40" />
            <span className="rounded-lg bg-bronze/15 px-3 py-2 text-bronze ring-1 ring-bronze/30">AI grader</span>
          </div>
        </Tile>
        <Tile className="lg:col-span-3" delay={0.05}>
          <TileTitle icon={Clock} title="Running out of time isn't fatal" body="Time ran out before they clicked Submit? Their last saved draft is submitted for them." />
          <NoLostWork />
        </Tile>
        <Tile className="lg:col-span-3" delay={0.1}>
          <TileTitle icon={Check} title="Ranked only when comparable" body="Fully scored answers are ranked. Anything uncertain waits for you. It's never pushed down the list." />
          <div className="mt-8 flex flex-wrap gap-2">
            <StatusBadge status="verified">Ranked</StatusBadge>
            <StatusBadge status="review">Needs your review</StatusBadge>
          </div>
        </Tile>
        <Tile className="lg:col-span-3" delay={0.15}>
          <TileTitle icon={Gavel} title="People make decisions" body="Advance, hold or reject is always a human choice." />
          <Decide />
        </Tile>
      </div>
    </section>
  );
}
