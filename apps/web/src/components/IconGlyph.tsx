/**
 * Renders an FR-15 library icon by id as inline SVG:
 * - Authentic locally bundled multi-color brand logos (`svgContent`) for AWS,
 *   Azure, GCP / Google APIs, and popular infrastructure tools.
 * - Original monochrome generic stroke icons (`path`) otherwise.
 * Unknown ids render a neutral service glyph so every diagram node retains a
 * visible icon affordance even when a stale or unsupported icon is requested.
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
  if (!def) {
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
        data-icon-id="generic:service"
        aria-hidden="true"
      >
        <rect x="4" y="4" width="16" height="16" rx="3" />
        <path d="M8 9h8M8 13h8M8 17h5" />
      </svg>
    );
  }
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
