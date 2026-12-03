import { Form, Rate } from 'antd'
import type { FC } from 'react'
import styled from 'styled-components'

/** Importance a new reference gets when the dialog leaves the stars untouched. */
export const DEFAULT_MANUAL_REFERENCE_IMPORTANCE = 5

/**
 * The importance stored for a reference added by hand: the stars' value (0 to 10, where 0 means the
 * stars were cleared) or the default when the form holds no number.
 */
export function manualReferenceImportance(value: unknown): number {
  return typeof value === 'number' ? value : DEFAULT_MANUAL_REFERENCE_IMPORTANCE
}

/**
 * The importance stars of the 手动添加文献 dialog, bound to the form field `importance`. The styled
 * frame sits outside the bound item, because Form.Item hands its value and onChange to its direct
 * child only.
 */
export const ManualReferenceImportanceField: FC<{ label: string }> = ({ label }) => (
  <Form.Item label={label}>
    <ImportanceFrame>
      <Form.Item name="importance" initialValue={DEFAULT_MANUAL_REFERENCE_IMPORTANCE} noStyle>
        <Rate count={10} />
      </Form.Item>
    </ImportanceFrame>
  </Form.Item>
)

const ImportanceFrame = styled.div`
  --references-importance-empty-star: rgba(105, 120, 108, 0.46);
  --references-importance-filled-star: #f59e0b;
  --references-importance-filled-star-glow: rgba(245, 158, 11, 0.28);

  [theme-mode='dark'] & {
    --references-importance-empty-star: rgba(224, 232, 224, 0.34);
    --references-importance-filled-star: #fbbf24;
    --references-importance-filled-star-glow: rgba(251, 191, 36, 0.24);
  }

  min-height: 52px; display: flex; align-items: center; padding: 0 14px; border-radius: 14px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 16%, var(--color-border) 84%);
  background: color-mix(in srgb, var(--color-primary) 6%, var(--color-background) 94%);
  box-shadow: 0 8px 18px rgba(15, 23, 42, 0.04), inset 0 1px 0 color-mix(in srgb, var(--color-background) 72%, white 28%);

  [theme-mode='dark'] & {
    border-color: rgba(148, 163, 184, 0.18); background: rgba(255, 255, 255, 0.03);
    box-shadow: 0 10px 22px rgba(0, 0, 0, 0.16), inset 0 1px 0 rgba(255, 255, 255, 0.04);
  }

  .ant-rate { font-size: 18px; }

  .ant-rate-star { margin-inline-end: 5px !important; transition: transform 0.18s ease, opacity 0.18s ease; }

  .ant-rate-star-first,
  .ant-rate-star-second {
    color: var(--references-importance-empty-star); text-shadow: none;
    transition: color 0.18s ease, text-shadow 0.18s ease;
  }

  .ant-rate-star-full .ant-rate-star-first,
  .ant-rate-star-full .ant-rate-star-second,
  .ant-rate-star-half .ant-rate-star-first {
    color: var(--references-importance-filled-star);
    text-shadow: 0 0 10px var(--references-importance-filled-star-glow);
  }

  .ant-rate-star:hover,
  .ant-rate-star-focused { transform: translateY(-1px); }

  .ant-rate-star-zero { opacity: 1; }

  .ant-rate-star:hover .ant-rate-star-first,
  .ant-rate-star:hover .ant-rate-star-second {
    color: color-mix(in srgb, var(--references-importance-filled-star) 72%, white 28%);
  }
`
