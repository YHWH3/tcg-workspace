import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from './utils';

/**
 * A sideways-scrolling row (board columns) that shows it can scroll: a soft
 * fade and a round arrow button appear on whichever side has more to see.
 */
export function ScrollRow({ className, children, label = 'columns' }: { className?: string; children: ReactNode; label?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ left: false, right: false });
  const update = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const left = el.scrollLeft > 4;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setEdge((e) => (e.left === left && e.right === right ? e : { left, right }));
  }, []);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    let frame = 0;
    const later = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    };
    const observer = new ResizeObserver(later);
    observer.observe(el);
    el.addEventListener('scroll', later, { passive: true });
    update();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      el.removeEventListener('scroll', later);
    };
  }, [update]);
  // Columns can grow or shrink without the row itself resizing.
  useEffect(update);
  const by = (dir: 1 | -1) => {
    const el = ref.current;
    if (el) el.scrollBy({ left: dir * Math.max(240, el.clientWidth * 0.7), behavior: 'smooth' });
  };
  const button = 'absolute top-4 z-10 flex h-9 w-9 items-center justify-center rounded-full border border-neutral-200 bg-white/95 text-neutral-700 shadow-md backdrop-blur transition hover:bg-white hover:text-neutral-900 dark:border-neutral-700 dark:bg-neutral-900/95 dark:text-neutral-200 dark:hover:bg-neutral-800';
  return (
    <div className="relative h-full min-h-0">
      <div ref={ref} className={className}>
        {children}
      </div>
      <div aria-hidden className={cn('pointer-events-none absolute inset-y-0 left-0 w-14 bg-gradient-to-r from-white to-transparent transition-opacity dark:from-neutral-950', edge.left ? 'opacity-100' : 'opacity-0')} />
      <div aria-hidden className={cn('pointer-events-none absolute inset-y-0 right-0 w-14 bg-gradient-to-l from-white to-transparent transition-opacity dark:from-neutral-950', edge.right ? 'opacity-100' : 'opacity-0')} />
      {edge.left && (
        <button type="button" className={cn(button, 'left-1')} aria-label={`Scroll ${label} left`} onClick={() => by(-1)}>
          <ChevronLeft size={18} />
        </button>
      )}
      {edge.right && (
        <button type="button" className={cn(button, 'right-1')} aria-label={`Scroll ${label} right`} onClick={() => by(1)}>
          <ChevronRight size={18} />
        </button>
      )}
    </div>
  );
}
