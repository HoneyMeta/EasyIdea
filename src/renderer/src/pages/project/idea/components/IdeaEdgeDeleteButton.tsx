import styled from 'styled-components'

export const IdeaEdgeDeleteButton = styled.button`
  display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; padding: 0;
  border: 1px solid rgba(239, 68, 68, 0.28); border-radius: 999px; background: rgba(255, 255, 255, 0.96);
  color: #ef4444; box-shadow: 0 8px 18px rgba(15, 23, 42, 0.14), inset 0 1px 0 rgba(255, 255, 255, 0.9);
  cursor: pointer; pointer-events: all;
  transition: transform 0.16s ease, border-color 0.16s ease, background 0.16s ease, color 0.16s ease, box-shadow 0.16s ease;

  &:hover {
    transform: translateY(-1px); border-color: rgba(239, 68, 68, 0.72); background: #ef4444; color: #ffffff;
    box-shadow: 0 10px 22px rgba(239, 68, 68, 0.22);
  }

  &:active { transform: translateY(0); }

  body[theme-mode='dark'] & {
    border-color: rgba(248, 113, 113, 0.32); background: rgba(15, 23, 42, 0.94); color: #f87171;
    box-shadow: 0 10px 22px rgba(0, 0, 0, 0.34), inset 0 1px 0 rgba(255, 255, 255, 0.04);
  }

  body[theme-mode='dark'] &:hover {
    border-color: rgba(248, 113, 113, 0.78); background: #dc2626; color: #ffffff;
    box-shadow: 0 12px 24px rgba(220, 38, 38, 0.24);
  }
`
