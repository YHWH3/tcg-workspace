import { useLayoutEffect, useRef } from 'react';

/** Grows to fit its text, so a long title is never cut off. */
export function AutoTextarea(props: React.ComponentProps<'textarea'>) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const fit = () => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  };
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    fit();
    // Width and text-size changes can rewrap text without an input. Measuring
    // waits a frame: resizing inside the observer would report a loop.
    const size = () => `${el.clientWidth}:${getComputedStyle(el).fontSize}`;
    let last = size();
    let frame = 0;
    const observer = new ResizeObserver(() => {
      if (size() === last) return;
      last = size();
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    });
    observer.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, []);
  useLayoutEffect(fit, [props.value]);
  return <textarea {...props} ref={ref} rows={1} onInput={fit} />;
}
