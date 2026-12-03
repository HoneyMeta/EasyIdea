import { useCodeStyle } from '@renderer/context/CodeStyleProvider'
import { Card } from 'antd'
import { npxFinder } from 'npx-scope-finder'
import type { FC } from 'react'
import { memo, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

/** The description tab: the README of the npm package the server was found under, rendered as markdown. */
const MCPDescription: FC<{ searchKey: string }> = ({ searchKey }) => {
  const { t } = useTranslation()
  const render = useCodeStyle().shikiMarkdownIt
  const [readme, setReadme] = useState({ html: '', pending: false })

  useEffect(() => {
    let live = true
    setReadme((now) => ({ ...now, pending: true }))
    const lookup = npxFinder(searchKey).then(async (packages) => {
      const markdown = packages[0]?.original?.readme ?? t('settings.mcp.noDescriptionAvailable')
      const html = await render(markdown)
      if (live) setReadme((now) => ({ ...now, html }))
    })
    void lookup.finally(() => live && setReadme((now) => ({ ...now, pending: false })))
    return () => {
      live = false
    }
  }, [render, searchKey, t])

  return (
    <div className="pt-2" style={{ maxWidth: 'calc(100vw - var(--sidebar-width) - var(--settings-width) - 75px)' }}>
      <Card loading={readme.pending}>
        <div className="markdown" dangerouslySetInnerHTML={{ __html: readme.html }} />
      </Card>
    </div>
  )
}

export default memo(MCPDescription)
