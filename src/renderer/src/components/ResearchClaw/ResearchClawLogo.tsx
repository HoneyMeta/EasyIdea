import type { FC } from 'react'

interface ResearchClawLogoProps {
  size?: number
}

const ResearchClawLogo: FC<ResearchClawLogoProps> = ({ size = 52 }) => {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="research-claw-bg" x1="10" y1="8" x2="56" y2="58" gradientUnits="userSpaceOnUse">
          <stop stopColor="#6EE7A8" />
          <stop offset="0.52" stopColor="#34C97B" />
          <stop offset="1" stopColor="#188F53" />
        </linearGradient>
        <linearGradient id="research-claw-glow" x1="12" y1="10" x2="52" y2="54" gradientUnits="userSpaceOnUse">
          <stop stopColor="#EFFEF6" stopOpacity="0.95" />
          <stop offset="1" stopColor="#D9FBE8" stopOpacity="0.22" />
        </linearGradient>
      </defs>
      <rect x="4" y="4" width="56" height="56" rx="18" fill="url(#research-claw-bg)" />
      <path
        d="M22.5 17.5C26 17.5 28.8 20.4 28.8 23.9V26.8C28.8 28.1 27.7 29.2 26.4 29.2H23.5C20 29.2 17.2 26.3 17.2 22.8V19.9C17.2 18.6 18.2 17.5 19.6 17.5H22.5Z"
        fill="white"
      />
      <path
        d="M41.5 17.5C44.9 17.5 47.8 20.4 47.8 23.9V26.8C47.8 28.1 46.7 29.2 45.4 29.2H42.5C39 29.2 36.2 26.3 36.2 22.8V19.9C36.2 18.6 37.2 17.5 38.5 17.5H41.5Z"
        fill="white"
        fillOpacity="0.98"
      />
      <path
        d="M31.8 24C35.5 24 38.5 27 38.5 30.7V38.2C38.5 43.4 34.3 47.6 29.1 47.6C23.9 47.6 19.7 43.4 19.7 38.2V34.8C19.7 30.8 22.9 27.6 26.9 27.6H28.9C29.8 27.6 30.5 26.9 30.5 26V25.3C30.5 24.6 31.1 24 31.8 24Z"
        fill="white"
      />
      <path
        d="M40.6 38.4C40.6 40.2 42.1 41.7 43.9 41.7C45.7 41.7 47.2 40.2 47.2 38.4C47.2 36.6 45.7 35.1 43.9 35.1C42.1 35.1 40.6 36.6 40.6 38.4Z"
        fill="#EFFFF6"
      />
      <path
        d="M15 18C15 14.7 17.7 12 21 12H43C48 12 52 16 52 21V43C52 46.3 49.3 49 46 49H44.6C45.9 48.1 47 46.7 47.7 45.1C51 44.1 53.4 41 53.4 37.4V21C53.4 15.9 49.1 11.6 44 11.6H21C17.4 11.6 14.3 14 13.3 17.3L15 18Z"
        fill="url(#research-claw-glow)"
        fillOpacity="0.7"
      />
    </svg>
  )
}

export default ResearchClawLogo
