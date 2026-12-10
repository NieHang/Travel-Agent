/** Fine architectural grid fading smoothly toward its edges, providing real DOM hairlines for Liquid Glass refraction on pure white and obsidian canvases. */
export function StageGrid({
  cols = 19,
  rows = 11,
  className = '',
}: {
  cols?: number
  rows?: number
  className?: string
}) {
  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none absolute top-1/2 left-1/2 -z-10 grid -translate-x-1/2 -translate-y-1/2 ${className}`}
      style={{ gridTemplateColumns: `repeat(${cols}, 44px)` }}
    >
      {Array.from({ length: cols * rows }, (_, i) => {
        const col = i % cols
        const row = Math.floor(i / cols)
        const distance = Math.hypot(
          (col - (cols - 1) / 2) / (cols / 2),
          (row - (rows - 1) / 2) / (rows / 2),
        )
        const opacity = Math.min(1, Math.max(0, (1 - distance) / 0.55))
        return (
          <span
            key={i}
            className="relative size-11"
            style={{ opacity: Number(opacity.toFixed(3)) }}
          >
            <span className="absolute inset-x-0 top-0 h-px bg-black/[0.06] dark:bg-white/[0.07]" />
            <span className="absolute inset-y-0 left-0 w-px bg-black/[0.06] dark:bg-white/[0.07]" />
          </span>
        )
      })}
    </div>
  )
}
