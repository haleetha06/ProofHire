'use client';
import { useRef } from 'react';
import { motion, useScroll, useSpring, useTransform } from 'motion/react';
import { FileText, MessagesSquare, ScanEye, ClipboardList, Sparkles, PenLine, Gavel } from 'lucide-react';
import { EASE, Eyebrow, Reveal, SectionTitle } from './primitives';

const PROBLEMS = [
  {
    icon: FileText,
    title: 'CVs are self-promotion',
    body: 'They show who writes the best summary of themselves, not who does the best work.',
  },
  {
    icon: MessagesSquare,
    title: 'Interviews reward confidence',
    body: 'Fluent talkers shine. Careful, quiet people who would do the job well often don’t.',
  },
  {
    icon: ScanEye,
    title: 'AI screeners are black boxes',
    body: 'A score with no reasoning can’t be checked, challenged or explained to the candidate.',
  },
];

export function Problem() {
  return (
    <section className="relative mx-auto max-w-6xl px-6 py-28">
      <Reveal className="max-w-3xl">
        <Eyebrow>The problem</Eyebrow>
        <SectionTitle>
          Most hiring signals measure the <em className="text-sand">story</em>, not the skill.
        </SectionTitle>
      </Reveal>
      <div className="mt-14 grid gap-4 [perspective:1000px] md:grid-cols-3">
        {PROBLEMS.map((p, i) => (
          <motion.div
            key={p.title}
            initial={{ opacity: 0, y: 30, rotateX: -12 }}
            whileInView={{ opacity: 1, y: 0, rotateX: 0 }}
            viewport={{ once: true, margin: '-60px' }}
            transition={{ duration: 0.8, ease: EASE, delay: i * 0.12 }}
            className="group rounded-3xl border border-paper/8 bg-ink-2/60 p-7 transition-colors hover:border-paper/20"
          >
            <p.icon className="size-5 text-paper/40 transition-colors group-hover:text-bronze" />
            <h3 className="mt-6 text-lg font-medium text-paper">{p.title}</h3>
            <p className="mt-2 leading-relaxed text-paper/55">{p.body}</p>
          </motion.div>
        ))}
      </div>
    </section>
  );
}

const STEPS = [
  {
    icon: ClipboardList,
    title: 'Describe the job',
    body: 'Paste a title and a description. That’s all ProofHire needs to start.',
  },
  {
    icon: Sparkles,
    title: 'AI drafts a work sample',
    body: 'A realistic task plus a 3–5 criterion rubric with clear anchors for every score. You edit it and approve it.',
  },
  {
    icon: PenLine,
    title: 'Candidates do the work',
    body: 'A timed session the server controls. Drafts save as they type, and if time runs out the work is submitted for them.',
  },
  {
    icon: Gavel,
    title: 'You review the evidence',
    body: 'Scores arrive with verified quotes. Override any score with a reason, then advance, hold or reject. Only you decide.',
  },
];

export function HowItWorks() {
  const ref = useRef<HTMLOListElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start 75%', 'end 55%'] });
  const line = useSpring(useTransform(scrollYProgress, [0, 1], [0, 1]), { stiffness: 120, damping: 30 });

  return (
    <section id="how" className="relative mx-auto max-w-6xl scroll-mt-20 px-6 py-28">
      <div className="grid gap-16 lg:grid-cols-[0.9fr_1.1fr]">
        <Reveal className="lg:sticky lg:top-32 lg:self-start">
          <Eyebrow>How it works</Eyebrow>
          <SectionTitle>From job post to a decision you can <em className="text-sand">explain</em>.</SectionTitle>
          <p className="mt-6 max-w-md text-lg leading-relaxed text-paper/55">
            Four steps. The AI does the drafting and the first read. People do the judging.
          </p>
        </Reveal>

        <ol ref={ref} className="relative space-y-6 pl-14">
          <div className="absolute left-[19px] top-2 bottom-2 w-px bg-paper/10" aria-hidden />
          <motion.div
            className="absolute left-[19px] top-2 bottom-2 w-px origin-top bg-gradient-to-b from-bronze via-sand to-sage"
            style={{ scaleY: line }}
            aria-hidden
          />
          {STEPS.map((s, i) => (
            <Reveal key={s.title} delay={i * 0.05} className="relative">
              <div className="absolute -left-14 top-5 grid size-10 place-items-center rounded-full border border-paper/15 bg-ink text-sand">
                <s.icon className="size-4" />
              </div>
              <div className="rounded-3xl border border-paper/8 bg-ink-2/50 p-6 transition-colors hover:border-paper/20">
                <p className="font-mono text-xs text-paper/35">0{i + 1}</p>
                <h3 className="mt-1 text-xl font-medium text-paper">{s.title}</h3>
                <p className="mt-2 leading-relaxed text-paper/55">{s.body}</p>
              </div>
            </Reveal>
          ))}
        </ol>
      </div>
    </section>
  );
}
