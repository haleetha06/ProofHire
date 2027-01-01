'use client';
// Small building blocks shared by the landing page sections.
import { useEffect, useRef } from 'react';
import { animate, motion, useInView, useReducedMotion, type HTMLMotionProps } from 'motion/react';
import { cn } from '@/lib/utils';

export const EASE = [0.22, 1, 0.36, 1] as const; // soft "expo out": fast start, gentle settle

/** Fades and lifts its children into place the first time they scroll into view. */
export function Reveal({ delay = 0, y = 24, className, ...rest }: HTMLMotionProps<'div'> & { delay?: number; y?: number }) {
  return (
    <motion.div
      initial={{ opacity: 0, y }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-80px' }}
      transition={{ duration: 0.8, ease: EASE, delay }}
      className={className}
      {...rest}
    />
  );
}

/** A number that counts to `value` when it first appears, and animates smoothly whenever `value` changes. */
export function Counter({ value, decimals = 0, duration = 1.4, className }: {
  value: number; decimals?: number; duration?: number; className?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true, margin: '-40px' });
  const from = useRef(0);
  const reduce = useReducedMotion();

  useEffect(() => {
    const el = ref.current;
    if (!el || !inView) return;
    if (reduce) {
      el.textContent = value.toFixed(decimals);
      from.current = value;
      return;
    }
    const controls = animate(from.current, value, {
      duration,
      ease: EASE,
      onUpdate: (v) => { el.textContent = v.toFixed(decimals); },
    });
    from.current = value;
    return () => controls.stop();
  }, [inView, value, decimals, duration, reduce]);

  return <span ref={ref} className={cn('tabular-nums', className)}>{(0).toFixed(decimals)}</span>;
}

export function Eyebrow({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <p className={cn('mb-4 font-mono text-[11px] uppercase tracking-[0.22em] text-sand/80', className)}>
      {children}
    </p>
  );
}

export function SectionTitle({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <h2 className={cn('font-display text-4xl leading-[1.05] tracking-tight text-paper sm:text-5xl md:text-6xl', className)}>
      {children}
    </h2>
  );
}

type Status = 'verified' | 'review' | 'flagged' | 'neutral';
const STATUS: Record<Status, string> = {
  verified: 'bg-sage/12 text-sage ring-sage/30',
  review: 'bg-ochre/12 text-ochre ring-ochre/30',
  flagged: 'bg-brick/12 text-brick ring-brick/30',
  neutral: 'bg-paper/5 text-paper/70 ring-paper/15',
};
export function StatusBadge({ status, children, className }: { status: Status; children: React.ReactNode; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset', STATUS[status], className)}>
      <span className="size-1.5 rounded-full bg-current" aria-hidden />
      {children}
    </span>
  );
}
