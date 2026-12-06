import { encode } from 'uqr';

/**
 * QR code drawn as one SVG path from the module matrix (no HTML injection, no image service:
 * the TOTP secret never leaves the browser).
 */
export function QrCode({
  value,
  label,
  size = 192,
}: {
  value: string;
  label: string;
  size?: number;
}) {
  const { data } = encode(value, { border: 2 });
  const cells = data.length;
  let path = '';
  data.forEach((row, y) => {
    row.forEach((dark, x) => {
      if (dark) path += `M${String(x)} ${String(y)}h1v1h-1z`;
    });
  });
  return (
    <svg
      role="img"
      aria-label={label}
      width={size}
      height={size}
      viewBox={`0 0 ${String(cells)} ${String(cells)}`}
      shapeRendering="crispEdges"
      className="rounded-md"
    >
      {/* Always black on white: scanners need the contrast, also in dark mode. */}
      <rect width={cells} height={cells} fill="#ffffff" />
      <path d={path} fill="#000000" />
    </svg>
  );
}
