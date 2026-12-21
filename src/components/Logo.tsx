export function PairwiseLogo({
  dark = false,
  size = 'md',
}: {
  dark?: boolean;
  size?: 'sm' | 'md' | 'lg';
}) {
  const iconSize = size === 'sm' ? 22 : size === 'lg' ? 30 : 26;
  const textSize =
    size === 'sm' ? 'text-[17px]' : size === 'lg' ? 'text-2xl' : 'text-[21px]';

  return (
    <span className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 select-none">
      <svg
        width={iconSize}
        height={iconSize}
        viewBox="0 0 32 32"
        fill="none"
        aria-hidden="true"
      >
        <rect
          width="32"
          height="32"
          rx="9"
          fill={dark ? '#FAFAF7' : '#17181D'}
        />
        <path
          d="M8.5 21.5L13.5 10.5"
          stroke="#3765F5"
          strokeWidth="3.5"
          strokeLinecap="round"
        />
        <path
          d="M16 21.5L21 10.5"
          stroke="#FF7139"
          strokeWidth="3.5"
          strokeLinecap="round"
        />
        <circle cx="24" cy="21" r="2.4" fill="#B9E84B" />
      </svg>
      <span
        className={`font-display font-bold tracking-[-0.03em] ${textSize} ${
          dark ? 'text-[#FAFAF7]' : 'text-[#17181D]'
        }`}
      >
        Pairwise
      </span>
    </span>
  );
}
