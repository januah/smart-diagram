/**
 * Renders an FR-15 library icon by id as inline SVG:
 * - Authentic locally bundled multi-color brand logos (`svgContent`) for AWS,
 *   Azure, GCP / Google APIs, and popular infrastructure tools.
 * - Original monochrome generic stroke icons (`path`) otherwise.
 * Unknown ids render nothing so a stale icon reference never breaks a canvas.
 */
import { findIcon } from '@smart-diagram/shared';

export function IconGlyph({
  iconId,
  size = 16,
  color,
  className,
}: {
  iconId: string | undefined;
  size?: number;
  color?: string;
  className?: string;
}) {
  const def = findIcon(iconId);
  if (!def) return null;
  if (def.svgContent) {
    return (
      <svg
        width={size}
        height={size}
        viewBox={def.viewBox ?? '0 0 24 24'}
        preserveAspectRatio="xMidYMid meet"
        className={className}
        data-icon-id={def.id}
        data-brand-icon="true"
        aria-hidden="true"
        dangerouslySetInnerHTML={{ __html: def.svgContent }}
      />
    );
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color ?? 'currentColor'}
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      data-icon-id={def.id}
      aria-hidden="true"
    >
      <path d={def.path} />
    </svg>
  );
}
