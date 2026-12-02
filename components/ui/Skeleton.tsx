interface SkeletonProps {
  className?: string;
}

/** Shared loading placeholder — a bare div sized/positioned by the caller
 *  via className, replacing ad-hoc `animate-pulse` blocks. */
export default function Skeleton({ className = "" }: SkeletonProps) {
  return <div className={`animate-pulse rounded-[14px] border border-line bg-card ${className}`} />;
}
