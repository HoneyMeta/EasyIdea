import { useDashboardStore } from '../store'

export default function DiffToggle() {
  const diffMode = useDashboardStore((s) => s.diffMode)
  const toggleDiffMode = useDashboardStore((s) => s.toggleDiffMode)
  const changedNodeIds = useDashboardStore((s) => s.changedNodeIds)
  const affectedNodeIds = useDashboardStore((s) => s.affectedNodeIds)

  const hasDiff = changedNodeIds.size > 0

  return (
    <div className="flex items-center gap-2">
      <button
        onClick={toggleDiffMode}
        disabled={!hasDiff}
        className={`rounded px-2 py-0.5 font-medium text-[11px] transition-colors ${
          diffMode && hasDiff
            ? 'bg-[var(--color-diff-changed-dim)] text-[var(--color-diff-changed)]'
            : hasDiff
              ? 'bg-elevated text-text-secondary hover:bg-surface'
              : 'cursor-not-allowed bg-elevated text-text-muted'
        }`}>
        {diffMode && hasDiff ? '隐藏高亮' : '显示高亮'}
      </button>

      {diffMode && hasDiff && (
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1">
            <span
              className="inline-block h-2 w-2 rounded-full"
              style={{ backgroundColor: 'var(--color-diff-changed)' }}
            />
            <span className="text-[11px] text-text-secondary">
              改动
              <span className="ml-0.5 text-text-muted">({changedNodeIds.size})</span>
            </span>
          </div>
          <div className="flex items-center gap-1">
            <span
              className="inline-block h-2 w-2 rounded-full"
              style={{ backgroundColor: 'var(--color-diff-affected)' }}
            />
            <span className="text-[11px] text-text-secondary">
              相关
              <span className="ml-0.5 text-text-muted">({affectedNodeIds.size})</span>
            </span>
          </div>
        </div>
      )}
    </div>
  )
}
