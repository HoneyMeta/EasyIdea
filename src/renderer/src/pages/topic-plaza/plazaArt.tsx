/**
 * 选题广场共用自绘插画（指南针 / 灵感星座 / 空状态）。
 * 隐喻：指南针=为选题指明方向；星座网络=灵感导图项目。翡翠 + 琥珀双色，浅色玻璃基调。
 */

/** 指南针 / 北极星。stroke 控制环与刻度颜色（绿底用白、浅底用翡翠）。 */
export function CompassMark({ size = 30, stroke = 'rgba(255,255,255,0.6)' }: { size?: number; stroke?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden>
      <circle cx="16" cy="16" r="13.2" stroke={stroke} strokeWidth="1.4" />
      {[0, 90, 180, 270].map((deg) => (
        <line
          key={deg}
          x1="16"
          y1="3.4"
          x2="16"
          y2="5.8"
          stroke={stroke}
          strokeWidth="1.4"
          strokeLinecap="round"
          transform={`rotate(${deg} 16 16)`}
        />
      ))}
      <path d="M16 5 L19.4 16 L16 16 Z" fill="#fcd34d" />
      <path d="M16 5 L12.6 16 L16 16 Z" fill="#fbbf24" />
      <path d="M16 27 L12.6 16 L16 16 Z" fill="#34d399" />
      <path d="M16 27 L19.4 16 L16 16 Z" fill="#10b981" />
      <circle cx="16" cy="16" r="2.2" fill="#fff" />
      <circle cx="16" cy="16" r="1" fill="#047857" />
    </svg>
  )
}

/** 极淡的灵感网络星座。 */
export function IdeaConstellation({
  width = 240,
  height = 150,
  stroke = 'rgba(16,185,129,0.4)',
  dot = '#34d399'
}: {
  width?: number
  height?: number
  stroke?: string
  dot?: string
}) {
  const nodes = [
    [22, 96],
    [70, 40],
    [108, 112],
    [150, 58],
    [196, 30],
    [186, 104],
    [232, 74]
  ]
  const links = [
    [0, 1],
    [1, 2],
    [1, 3],
    [3, 4],
    [3, 5],
    [4, 6],
    [5, 6]
  ]
  return (
    <svg width={width} height={height} viewBox="0 0 240 150" fill="none" aria-hidden>
      <g stroke={stroke} strokeWidth="1">
        {links.map(([a, b], i) => (
          <line key={i} x1={nodes[a][0]} y1={nodes[a][1]} x2={nodes[b][0]} y2={nodes[b][1]} />
        ))}
      </g>
      {nodes.map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r={i % 3 === 0 ? 3.4 : 2.2} fill={dot} />
      ))}
      <circle cx={nodes[4][0]} cy={nodes[4][1]} r="3.6" fill="#fbbf24" />
    </svg>
  )
}

/** 空状态插画：罗盘 + 虚线轨道 + 散落灵感节点，翡翠浅色调。 */
export function PlazaEmptyArt() {
  return (
    <svg width="168" height="168" viewBox="0 0 168 168" fill="none" aria-hidden>
      <defs>
        <radialGradient id="plazaEmptyGlow" cx="50%" cy="44%" r="58%">
          <stop offset="0%" stopColor="#d1fae5" stopOpacity="0.9" />
          <stop offset="100%" stopColor="#d1fae5" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="plazaEmptyDisc" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="100%" stopColor="#ecfdf5" />
        </linearGradient>
      </defs>

      <circle cx="84" cy="80" r="80" fill="url(#plazaEmptyGlow)" />

      {/* 虚线轨道 */}
      <ellipse cx="84" cy="84" rx="64" ry="40" stroke="#6ee7b7" strokeWidth="1.4" strokeDasharray="4 7" opacity="0.7" />

      {/* 散落灵感节点 */}
      <circle cx="22" cy="58" r="3" fill="#34d399" opacity="0.7" />
      <circle cx="150" cy="56" r="2.4" fill="#34d399" opacity="0.6" />
      <circle cx="140" cy="120" r="3.4" fill="#fbbf24" opacity="0.85" />
      <circle cx="30" cy="118" r="2.6" fill="#34d399" opacity="0.55" />

      {/* 罗盘主体 */}
      <circle cx="84" cy="80" r="42" fill="url(#plazaEmptyDisc)" stroke="#a7f3d0" strokeWidth="2" />
      <circle cx="84" cy="80" r="42" stroke="#10b981" strokeWidth="1" opacity="0.18" />
      {[0, 45, 90, 135, 180, 225, 270, 315].map((deg) => (
        <line
          key={deg}
          x1="84"
          y1="42"
          x2="84"
          y2={deg % 90 === 0 ? 49 : 46}
          stroke="#34d399"
          strokeWidth={deg % 90 === 0 ? 2 : 1.2}
          strokeLinecap="round"
          transform={`rotate(${deg} 84 80)`}
        />
      ))}
      {/* 指针 */}
      <path d="M84 50 L93 80 L84 80 Z" fill="#fcd34d" />
      <path d="M84 50 L75 80 L84 80 Z" fill="#fbbf24" />
      <path d="M84 110 L75 80 L84 80 Z" fill="#34d399" />
      <path d="M84 110 L93 80 L84 80 Z" fill="#10b981" />
      <circle cx="84" cy="80" r="5" fill="#ffffff" stroke="#10b981" strokeWidth="1.5" />
    </svg>
  )
}
