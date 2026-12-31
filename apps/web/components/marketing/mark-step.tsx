/**
 * The Agency OS mark, one shape for each step of a deal: the disc is the signature, the squares
 * are the project and the invoice, the quarter circle is the payment. Decoration only.
 */
export function MarkStep({ step }: { step: 1 | 2 | 3 | 4 }) {
  const tone = (n: number) =>
    n > step ? 'fill-border-strong' : n === 4 ? 'fill-highlight' : 'fill-primary';
  return (
    <svg viewBox="0 0 80 80" width={40} height={40} aria-hidden="true" className="shrink-0">
      <circle cx="18" cy="18" r="18" className={tone(1)} />
      <rect x="44" y="0" width="36" height="36" rx="4" className={tone(2)} />
      <rect x="0" y="44" width="36" height="36" rx="4" className={tone(3)} />
      <path d="M44 80A36 36 0 0 1 80 44V80Z" className={tone(4)} />
    </svg>
  );
}
