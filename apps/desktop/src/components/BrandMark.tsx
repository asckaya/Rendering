import { renderingMark } from '../brand';

export function BrandMark({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 34" aria-hidden="true">
      <path d={renderingMark} fill="currentColor" fillRule="evenodd" />
    </svg>
  );
}
