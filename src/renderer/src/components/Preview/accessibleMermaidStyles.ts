const ACCESSIBLE_MERMAID_STYLE = `<style data-easyidea-mermaid-accessible="true">
  .node rect,
  .node circle,
  .node ellipse,
  .node polygon,
  .node path,
  .cluster rect,
  .cluster polygon,
  .mindmap-node > rect,
  .mindmap-node > circle,
  .mindmap-node > ellipse,
  .mindmap-node > polygon,
  .mindmap-node > path,
  .label-container {
    fill: #f8fafc !important;
    stroke: #94a3b8 !important;
  }

  .edgeLabel rect,
  .edgeLabel .label rect,
  .cluster-label rect {
    fill: rgba(248, 250, 252, 0.96) !important;
    stroke: #cbd5e1 !important;
  }

  text,
  tspan,
  .nodeLabel,
  .label,
  .cluster-label,
  .edgeLabel {
    fill: #0f172a !important;
    color: #0f172a !important;
  }

  .edgePath path,
  .flowchart-link,
  line,
  polyline,
  path.path {
    stroke: #64748b !important;
  }

  marker path {
    fill: #64748b !important;
    stroke: #64748b !important;
  }
</style>`

export function applyAccessibleMermaidStyles(svg: string) {
  if (!svg || !svg.includes('<svg') || svg.includes('data-easyidea-mermaid-accessible')) {
    return svg
  }

  return svg.replace(/<svg\b([^>]*)>/i, `<svg$1>${ACCESSIBLE_MERMAID_STYLE}`)
}
