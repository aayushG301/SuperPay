'use client';

import { useEffect, useRef, useState } from 'react';
import { formatINR, formatISTDateTime } from '@superpay/shared';

export function MoneyAmount({
  amount,
  signed,
  animate = false,
  className = '',
}: {
  amount: number;
  signed?: 'IN' | 'OUT';
  animate?: boolean;
  className?: string;
}) {
  const [display, setDisplay] = useState(amount);
  const prevRef = useRef(amount);

  useEffect(() => {
    if (!animate) {
      setDisplay(amount);
      prevRef.current = amount;
      return;
    }
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced || prevRef.current === amount) {
      setDisplay(amount);
      prevRef.current = amount;
      return;
    }

    const start = prevRef.current;
    const diff = amount - start;
    const duration = 350;
    const startTs = performance.now();
    let raf = 0;

    const step = (now: number) => {
      const t = Math.min(1, (now - startTs) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplay(Math.round(start + diff * eased));
      if (t < 1) {
        raf = requestAnimationFrame(step);
      } else {
        prevRef.current = amount;
      }
    };

    raf = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf);
    };
  }, [amount, animate]);

  const prefix = signed === 'IN' ? '+' : signed === 'OUT' ? '−' : '';
  return <span className={`tabular-nums ${className}`}>{`${prefix}${formatINR(display)}`}</span>;
}

function relativeTimeLabel(iso: string): string {
  const diffSec = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (Math.abs(diffSec) < 60) return 'just now';
  const diffMin = Math.round(diffSec / 60);
  if (Math.abs(diffMin) < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (Math.abs(diffHr) < 24) return `${diffHr}h ago`;
  const diffDays = Math.round(diffHr / 24);
  return `${diffDays}d ago`;
}

export function IstTimestamp({ iso }: { iso: string }) {
  return (
    <time dateTime={iso} title={`${relativeTimeLabel(iso)} (IST)`} className="whitespace-nowrap">
      {formatISTDateTime(iso)} IST
    </time>
  );
}
