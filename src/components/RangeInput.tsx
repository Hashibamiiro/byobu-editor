import {forwardRef, useCallback, useLayoutEffect, useRef} from 'react';
import type {ChangeEvent, FormEvent, InputHTMLAttributes} from 'react';
import '../styles/range.css';

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & {type?: 'range'};

function applyProgress(el: HTMLInputElement | null) {
  if (!el) return;
  const min = el.min === '' ? 0 : Number(el.min);
  const max = el.max === '' ? 100 : Number(el.max);
  const value = Number(el.value);
  const ratio = max > min && Number.isFinite(value)
    ? Math.min(1, Math.max(0, (value - min) / (max - min)))
    : 0;
  el.style.setProperty('--range-progress', `${ratio * 100}%`);
}

export const RangeInput = forwardRef<HTMLInputElement, Props>(function RangeInput(props, outerRef) {
  const ref = useRef<HTMLInputElement | null>(null);
  const setRef = useCallback((el: HTMLInputElement | null) => {
    ref.current = el;
    if (typeof outerRef === 'function') outerRef(el);
    else if (outerRef) outerRef.current = el;
  }, [outerRef]);
  useLayoutEffect(() => { applyProgress(ref.current); });
  const {onInput, onChange, ...rest} = props;
  function handleInput(e: FormEvent<HTMLInputElement>) {
    applyProgress(e.currentTarget);
    onInput?.(e);
  }
  function handleChange(e: ChangeEvent<HTMLInputElement>) {
    applyProgress(e.currentTarget);
    onChange?.(e);
  }
  return <input {...rest} ref={setRef} type="range" onInput={handleInput} onChange={handleChange}/>;
});
