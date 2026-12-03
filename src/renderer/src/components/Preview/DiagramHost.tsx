import styled from 'styled-components'

/** Values of the custom properties the shadow root's host style reads (see shadowSvg.ts). */
const SURFACES = {
  /** a white card with a thin border: Graphviz and PlantUML draw on white */
  card: { background: 'white', border: '0.5px solid var(--color-code-background)', radius: '8px' },
  /** nothing around the drawing, which brings its own background: Mermaid and SVG */
  bare: { background: 'transparent', border: 'unset', radius: 'unset' }
}

/** The element a preview draws its shadow root into. */
export const DiagramHost = styled.div<{ $surface: keyof typeof SURFACES }>`
  --shadow-host-background-color: ${({ $surface }) => SURFACES[$surface].background};
  --shadow-host-border: ${({ $surface }) => SURFACES[$surface].border};
  --shadow-host-border-radius: ${({ $surface }) => SURFACES[$surface].radius};
`
