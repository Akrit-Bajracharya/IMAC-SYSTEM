import { useId } from 'react';

export interface AreaLineChartPoint {
  label: string;
  value: number;
  tooltip?: string;
}

interface AreaLineChartProps {
  points: AreaLineChartPoint[];
  targetValue?: number;
  targetLabel?: string;
  valueSuffix?: string;
  strokeColor?: string;
  ariaLabel: string;
}

/**
 * Plain SVG line chart with a shaded area underneath.
 * Works in both light and dark mode using semantic theme tokens.
 */
export function AreaLineChart({
  points,
  targetValue,
  targetLabel,
  valueSuffix = '',
  strokeColor = 'var(--imac-primary)',
  ariaLabel,
}: AreaLineChartProps) {
  const gradientId = useId();
  const width = 460;
  const height = 180;
  const padLeft = 34;
  const padRight = 16;
  const padTop = 16;
  const padBottom = 28;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const rawMax = Math.max(
    targetValue ?? 0,
    ...points.map((p) => p.value),
    1
  );
  const yMax = Math.ceil(rawMax * 1.15);

  const count = points.length;
  const getX = (idx: number) =>
    count <= 1
      ? padLeft + plotW / 2
      : padLeft + (idx / (count - 1)) * plotW;
  const getY = (val: number) =>
    padTop + plotH - Math.min(1, Math.max(0, val / yMax)) * plotH;

  const coords = points.map((p, idx) => ({
    x: getX(idx),
    y: getY(p.value),
    ...p,
  }));

  const linePath =
    coords.length > 0
      ? coords
          .map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
          .join(' ')
      : '';

  const baselineY = padTop + plotH;
  const areaPath =
    coords.length > 1
      ? `${linePath} L ${coords[coords.length - 1]!.x.toFixed(1)} ${baselineY.toFixed(1)} L ${coords[0]!.x.toFixed(1)} ${baselineY.toFixed(1)} Z`
      : '';

  const yTicks = [0, Math.round((yMax / 2) * 10) / 10, yMax];
  const targetY = targetValue !== undefined ? getY(targetValue) : null;

  return (
    <div className="w-full">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto overflow-visible"
        role="img"
        aria-label={ariaLabel}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={strokeColor} stopOpacity="0.28" />
            <stop offset="100%" stopColor={strokeColor} stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {/* Horizontal gridlines + Y-axis labels */}
        {yTicks.map((tick, idx) => {
          const y = getY(tick);
          return (
            <g key={idx}>
              <line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                stroke="var(--imac-border)"
                strokeWidth="1"
              />
              <text
                x={padLeft - 6}
                y={y + 3.5}
                textAnchor="end"
                fill="var(--imac-muted)"
                fontSize="10"
              >
                {tick}
              </text>
            </g>
          );
        })}

        {/* Standard shift target reference line */}
        {targetY !== null && (
          <g>
            <line
              x1={padLeft}
              y1={targetY}
              x2={width - padRight}
              y2={targetY}
              stroke="var(--imac-approve)"
              strokeWidth="1.5"
              strokeDasharray="4 3"
            />
            {targetLabel && (
              <text
                x={width - padRight}
                y={Math.max(padTop + 9, targetY - 4)}
                textAnchor="end"
                fill="var(--imac-approve)"
                fontSize="10"
                fontWeight="600"
              >
                {targetLabel}
              </text>
            )}
          </g>
        )}

        {/* Shaded area */}
        {areaPath && <path d={areaPath} fill={`url(#${gradientId})`} />}

        {/* Line */}
        {linePath && (
          <path
            d={linePath}
            fill="none"
            stroke={strokeColor}
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {/* Data points & X-axis labels */}
        {coords.map((c, idx) => (
          <g key={idx}>
            <circle
              cx={c.x}
              cy={c.y}
              r="4"
              fill="var(--imac-card)"
              stroke={strokeColor}
              strokeWidth="2.2"
            >
              <title>{c.tooltip ?? `${c.label}: ${c.value}${valueSuffix}`}</title>
            </circle>
            <text
              x={c.x}
              y={height - 8}
              textAnchor="middle"
              fill="var(--imac-muted)"
              fontSize="10"
            >
              {c.label}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}
