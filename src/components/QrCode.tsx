import { useMemo } from 'react';
import { createQrSvgPath } from '../lib/qr';

export function QrCode({ value, size = 168, label = 'QR code' }: { value: string; size?: number; label?: string }) {
  const { size: gridSize, path } = useMemo(() => createQrSvgPath(value), [value]);

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${gridSize} ${gridSize}`}
      role="img"
      aria-label={label}
      shapeRendering="crispEdges"
      className="block rounded-[6px] bg-white"
    >
      <rect width={gridSize} height={gridSize} fill="#FFFFFF" />
      <path d={path} fill="#08120E" />
    </svg>
  );
}
