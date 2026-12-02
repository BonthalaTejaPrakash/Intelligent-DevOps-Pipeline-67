import { BRAND_PATHS } from '../lib/brands';
import { InfinityIcon } from './InfinityIcon';

export function StatusBadge({ status }: { status: string }) {
  return (
    <span className="status-badge">
      <span className="h-1.5 w-1.5 rounded-[1px] bg-[#111111]" />
      {status}
    </span>
  );
}

export function BrandIcon({ provider, size = 20 }: { provider: string; size?: number }) {
  const path = BRAND_PATHS[provider];
  if (!path) {
    return (
      <span className="text-[11px] font-semibold uppercase tracking-wider text-[#111111]">
        {provider.slice(0, 2)}
      </span>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="shrink-0 text-[#111111]">
      <path fill="currentColor" d={path} />
    </svg>
  );
}

export function AppLogo({ size = 28 }: { size?: number }) {
  return (
    <span
      aria-hidden="true"
      className="flex shrink-0 items-center justify-center rounded-[10px] bg-[#111111] text-[#FFFFFF]"
      style={{ width: size, height: size }}
    >
      <InfinityIcon size={size} />
    </span>
  );
}
