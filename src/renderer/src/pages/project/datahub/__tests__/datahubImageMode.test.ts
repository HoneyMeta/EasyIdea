import { describe, expect, it } from 'vitest'

import {
  buildDatahubDraftPrompt,
  buildDatahubImageAssistantContextPrompt,
  buildDatahubImageSettingsPrompt,
  buildNextFigureName,
  isExplicitImageEditRequest,
  isExplicitImageGenerationRequest,
  isExplicitImageRequest,
  isExplicitStructuredCanvasRequest,
  resolveDatahubCurrentImagePath,
  shouldUseDatahubImageMode
} from '../datahubImageMode'

describe('datahubImageMode', () => {
  it('returns false when image mode is disabled', () => {
    expect(
      shouldUseDatahubImageMode({
        imageModeEnabled: false,
        itemType: 'figure',
        userMessage: '帮我润色这张图',
        hasManualImages: false
      })
    ).toBe(false)
  })

  it('routes figure requests to image mode by default', () => {
    expect(
      shouldUseDatahubImageMode({
        imageModeEnabled: true,
        itemType: 'figure',
        userMessage: '根据论文方法生成一个 publication-ready 示意图',
        hasManualImages: false
      })
    ).toBe(true)
  })

  it('keeps figure requests structured when user explicitly asks for editable canvas', () => {
    expect(
      shouldUseDatahubImageMode({
        imageModeEnabled: true,
        itemType: 'figure',
        userMessage: '请继续用 draw.io 可编辑画布更新这个 figure',
        hasManualImages: false
      })
    ).toBe(false)
  })

  it('keeps chart requests structured unless user explicitly asks for image editing', () => {
    expect(
      shouldUseDatahubImageMode({
        imageModeEnabled: true,
        itemType: 'chart',
        userMessage: '更新这张图的数据和标题',
        hasManualImages: false
      })
    ).toBe(false)

    expect(
      shouldUseDatahubImageMode({
        imageModeEnabled: true,
        itemType: 'chart',
        userMessage: '把这张 chart 改成海报风并润色配色',
        hasManualImages: false
      })
    ).toBe(true)
  })

  it('routes chart-like figure requests to image mode when the toggle is on', () => {
    expect(
      shouldUseDatahubImageMode({
        imageModeEnabled: true,
        itemType: 'chart',
        userMessage: '根据这篇论文，生成示意图吧',
        hasManualImages: false
      })
    ).toBe(true)
  })

  it('always treats manual images as image tasks when toggle is on', () => {
    expect(
      shouldUseDatahubImageMode({
        imageModeEnabled: true,
        itemType: 'table',
        userMessage: '先看看这张图',
        hasManualImages: true
      })
    ).toBe(true)
  })

  it('detects explicit image and structured keywords', () => {
    expect(isExplicitImageRequest('请帮我重绘并高清放大')).toBe(true)
    expect(isExplicitImageEditRequest('请帮我重绘并高清放大')).toBe(true)
    expect(isExplicitImageGenerationRequest('根据论文描述直接生成一张学术示意图')).toBe(true)
    expect(isExplicitImageEditRequest('根据论文描述直接生图')).toBe(false)
    expect(isExplicitStructuredCanvasRequest('请继续输出 draw.io XML')).toBe(true)
  })

  it('prefers replaced image over rendered image', () => {
    expect(
      resolveDatahubCurrentImagePath({
        userReplacedImagePath: 'F:/tmp/final-ai.png',
        renderedImagePath: 'F:/tmp/final.png'
      } as any)
    ).toBe('F:/tmp/final-ai.png')

    expect(
      resolveDatahubCurrentImagePath({
        userReplacedImagePath: '',
        renderedImagePath: 'F:/tmp/final.png'
      } as any)
    ).toBe('F:/tmp/final.png')
  })

  it('builds localized draft prompts for structured and image-first flows', () => {
    expect(
      buildDatahubDraftPrompt({
        itemType: 'figure',
        locale: 'zh-CN',
        preferImageOutput: true
      })
    ).toContain('优先输出最终图片')

    expect(
      buildDatahubDraftPrompt({
        itemType: 'figure',
        locale: 'en-US',
        preferImageOutput: false
      })
    ).toContain('editable canvas')

    expect(
      buildDatahubDraftPrompt({
        itemType: 'chart',
        locale: 'zh-CN'
      })
    ).toContain('统计图表初稿')
  })

  it('builds image settings prompt with custom preferences', () => {
    const prompt = buildDatahubImageSettingsPrompt({
      style: { preset: 'cvpr', custom: '' },
      tone: { preset: 'custom', custom: '深海蓝与冷白高对比' },
      complexity: { preset: 'complex_clear', custom: '' },
      illustrationRichness: { preset: 'rich', custom: '' }
    })

    expect(prompt).toContain('CVPR 顶刊风格')
    expect(prompt).toContain('深海蓝与冷白高对比')
    expect(prompt).toContain('复杂但清晰')
    expect(prompt).toContain('丰富')
    expect(prompt).toContain('单张最终图生成/改图')
    expect(prompt).toContain('用户已经打开“AI 生图”开关')
    expect(prompt).toContain('默认必须调用 easyidea-domain_datahub_image_generate')
    expect(prompt).toContain('不要仅用 datahub_update_item / datahub_render_svg_png')
    expect(prompt).toContain('当前 OpenCode 会话完成')
    expect(prompt).toContain('MCP 工具不得嵌套调用文本 AI')
    expect(prompt).toContain('primary_subtype')
    expect(prompt).toContain('一次性调用生图/改图工具，生成后一次性给出审计说明')
    expect(prompt).toContain('image_contract')
    expect(prompt).toContain('必画节点、必画关系、禁止关系、箭头方向规则、主流程面积权重、detail panel 预算')
    expect(prompt).toContain('finalFigureBrief 必须说明图文分工')
    expect(prompt).toContain('箭头只能表示真实的信息流、样本流、控制流、推理流、更新关系或流程方向')
    expect(prompt).toContain('主流程必须是最大视觉区域和第一阅读路径')
    expect(prompt).toContain('通过 / 有小问题 / 有明显问题 / 无法完成')
    expect(prompt).toContain('没有看到图片，未做视觉检查')
    expect(prompt).not.toContain('visible_preview_checked=false')
    expect(prompt).toContain('不要自动二次调用 datahub_image_generate / datahub_image_edit')
  })

  it('builds shared assistant context for non-DataHub image mode surfaces', () => {
    const prompt = buildDatahubImageAssistantContextPrompt({
      currentFileName: 'main.tex',
      currentFilePath: 'F:/works/paper/main.tex',
      moduleLabel: '一秒写作',
      projectName: 'Paper Demo',
      settings: {
        tone: { preset: 'custom', custom: '冷白科研插图' }
      },
      surfaceLabel: '一秒写作通用 AI 助手'
    })

    expect(prompt).toContain('当前 一秒写作通用 AI 助手 已开启“AI 生图”开关')
    expect(prompt).toContain('EasyIdea 生图 MCP 工具和相关 Skills')
    expect(prompt).toContain('插入 LaTeX/Markdown')
    expect(prompt).toContain('创建或更新 DataHub 图表条目')
    expect(prompt).toContain('datahub_upsert_citation')
    expect(prompt).toContain('file_replace/file_append 写入 \\includegraphics')
    expect(prompt).toContain('当前项目：Paper Demo')
    expect(prompt).toContain('当前文件路径：F:/works/paper/main.tex')
    expect(prompt).toContain('冷白科研插图')
  })

  it('builds the next figure name with stable numbering', () => {
    expect(buildNextFigureName(['AI Figure 1', 'Other', 'AI Figure 2'])).toBe('AI Figure 3')
    expect(buildNextFigureName(['Something Else'])).toBe('AI Figure 1')
  })
})
