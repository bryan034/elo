'use client';
import { useImperativeHandle, useLayoutEffect, useRef, type ComponentProps } from 'react';

type ChatInputProps = Omit<ComponentProps<'textarea'>, 'onKeyDown'>;

export function ChatInput({ ref, rows = 1, ...props }: ChatInputProps) {
 const input = useRef<HTMLTextAreaElement>(null);
 useImperativeHandle(ref, () => input.current!, []);
 useLayoutEffect(() => {
  const box = input.current;
  if (!box || rows !== 1) return;
  box.style.height = 'auto';
  box.style.height = `${box.scrollHeight + box.offsetHeight - box.clientHeight}px`;
 });
 return <textarea {...props} ref={input} rows={rows} onKeyDown={event => {
  if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
  event.preventDefault();
  event.currentTarget.form?.requestSubmit();
 }}/>;
}
