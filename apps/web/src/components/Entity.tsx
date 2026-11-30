import { useMemo } from 'react';

type EntityState = 'idle' | 'awake' | 'thinking' | 'dormant';
type EntitySize = 'xs' | 'sm' | 'md' | 'lg' | 'hero';

export function Entity({
  size = 'lg',
  state = 'idle',
  className = '',
}: {
  size?: EntitySize;
  state?: EntityState;
  className?: string;
}) {
  const particles = useMemo(
    () =>
      Array.from({ length: 18 }, (_, i) => ({
        angle: (i / 18) * Math.PI * 2,
        delay: (i % 7) * 0.4,
        radius: (34 + ((i * 13) % 26)) / 100,
        size: 1 + (i % 3),
      })),
    [],
  );
  return (
    <div className={`entity entity--${size} ${className}`} data-state={state} aria-hidden="true">
      <div className="entity-halo" />
      <div className="entity-orbit orbit-a" />
      <div className="entity-orbit orbit-b" />
      <div className="entity-orbit orbit-c" />
      <div className="entity-particles">
        {particles.map((p, i) => (
          <span
            key={i}
            style={{
              ['--angle' as string]: `${p.angle}rad`,
              ['--radius' as string]: `${p.radius}`,
              ['--delay' as string]: `${p.delay}s`,
              ['--size' as string]: `${p.size}px`,
            }}
          />
        ))}
      </div>
      <div className="entity-core">
        <div className="entity-filament filament-1" />
        <div className="entity-filament filament-2" />
        <div className="entity-filament filament-3" />
        <div className="entity-seed" />
      </div>
    </div>
  );
}
