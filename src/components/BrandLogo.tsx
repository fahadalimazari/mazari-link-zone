interface BrandLogoProps {
  compact?: boolean;
  subtitle?: string;
  size?: 'sm' | 'md';
}

export default function BrandLogo({ compact = false, subtitle, size = 'md' }: BrandLogoProps) {
  const iconDim = size === 'sm' ? 'h-8 w-8' : 'h-9 w-9';

  return (
    <div className="flex items-center gap-3 whitespace-nowrap shrink-0 select-none">
      <span
        className={`relative flex ${iconDim} shrink-0 items-center justify-center rounded-xl border border-blue-700/20 bg-gradient-to-br from-blue-600 to-indigo-700 shadow-sm`}
      >
        <svg viewBox="0 0 40 40" fill="none" className="h-6 w-6" aria-hidden="true">
          <path
            d="M8.5 29V11.5L17.5 22.5L20 19.2"
            stroke="#93C5FD"
            strokeWidth="3.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M31.5 29V11.5L22.5 22.5L20 19.2"
            stroke="#FFFFFF"
            strokeWidth="3.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="20" cy="11.5" r="2.2" fill="#34D399" />
        </svg>
      </span>
      {!compact && (
        <div className="min-w-0">
          <span className="block font-display text-[17px] font-bold tracking-tight text-slate-900 leading-none">
            Mazari Link Zone
          </span>
          {subtitle && (
            <span className="mt-1 block text-[11px] font-medium text-slate-500 leading-none">
              {subtitle}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
