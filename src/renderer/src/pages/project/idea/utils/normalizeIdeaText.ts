const ESCAPED_LINE_BREAK_PATTERN = /\\r\\n|\\[nr]/g
const LATEX_N_OR_R_COMMAND_PATTERN =
  /^\\(?:nabla|ne|neq|not|nu|nonumber|noindent|newline|norm|rightarrow|rangle|right|ref|rho|rbrace|rceil|rfloor)(?=$|[^A-Za-z])/

export function normalizeIdeaText(value: unknown): string {
  return String(value ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(ESCAPED_LINE_BREAK_PATTERN, (match, offset, text) => {
      if (match.length === 2 && LATEX_N_OR_R_COMMAND_PATTERN.test(text.slice(offset))) {
        return match
      }
      return '\n'
    })
}
