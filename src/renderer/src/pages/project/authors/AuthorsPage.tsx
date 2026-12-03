/**
 * Authors Page - 作者列表管理
 * 支持本人勾选、导师填写、与PPT联动、投稿常用字段
 */
import { PencilSimple, Plus, Star, Trash, UserCheck } from '@phosphor-icons/react'
import EmptyStateIllustration from '@renderer/components/EmptyStateIllustration'
import { db } from '@renderer/databases'
import { useTour } from '@renderer/hooks/useTour'
import { getAuthorsTourSteps } from '@renderer/services/tour'
import type { Author } from '@renderer/types/easyidea'
import {
  Button,
  Checkbox,
  Collapse,
  Drawer,
  Empty,
  Form,
  Input,
  message,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tag,
  Tooltip
} from 'antd'
import { useLiveQuery } from 'dexie-react-hooks'
import type { FC } from 'react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'
import styled, { css } from 'styled-components'
import { v4 as uuid } from 'uuid'

/** CRediT 作者贡献角色 */
const CREDIT_ROLES = [
  { value: 'conceptualization', label: '概念化 (Conceptualization)' },
  { value: 'methodology', label: '方法论 (Methodology)' },
  { value: 'software', label: '软件 (Software)' },
  { value: 'validation', label: '验证 (Validation)' },
  { value: 'formal_analysis', label: '形式分析 (Formal Analysis)' },
  { value: 'investigation', label: '调查研究 (Investigation)' },
  { value: 'resources', label: '资源 (Resources)' },
  { value: 'data_curation', label: '数据管理 (Data Curation)' },
  { value: 'writing_original', label: '撰写-原稿 (Writing - Original Draft)' },
  { value: 'writing_review', label: '撰写-审阅编辑 (Writing - Review & Editing)' },
  { value: 'visualization', label: '可视化 (Visualization)' },
  { value: 'supervision', label: '监督 (Supervision)' },
  { value: 'project_admin', label: '项目管理 (Project Administration)' },
  { value: 'funding', label: '资金获取 (Funding Acquisition)' }
]

/** 常用职称 */
const TITLE_OPTIONS = [
  { value: '教授', label: '教授 (Professor)' },
  { value: '副教授', label: '副教授 (Associate Professor)' },
  { value: '助理教授', label: '助理教授 (Assistant Professor)' },
  { value: '讲师', label: '讲师 (Lecturer)' },
  { value: '研究员', label: '研究员 (Researcher)' },
  { value: '副研究员', label: '副研究员 (Associate Researcher)' },
  { value: '助理研究员', label: '助理研究员 (Assistant Researcher)' },
  { value: '博士后', label: '博士后 (Postdoctoral Fellow)' },
  { value: '博士生', label: '博士生 (PhD Student)' },
  { value: '硕士生', label: '硕士生 (Master Student)' },
  { value: '本科生', label: '本科生 (Undergraduate)' },
  { value: '工程师', label: '工程师 (Engineer)' },
  { value: '高级工程师', label: '高级工程师 (Senior Engineer)' }
]

const AuthorsPage: FC = () => {
  const { id } = useParams<{ id: string }>()
  const { t } = useTranslation()
  const authors = useLiveQuery(() => (id ? db.authors.where('projectId').equals(id).sortBy('orderIndex') : []), [id])

  useTour({
    tourId: 'authors',
    steps: getAuthorsTourSteps(t),
    autoStart: true,
    projectIntro: true,
    delay: 1000
  })

  const [createOpen, setCreateOpen] = useState(false)
  const [editDrawer, setEditDrawer] = useState(false)
  const [selectedAuthor, setSelectedAuthor] = useState<Author | null>(null)
  const [showSupervisor, setShowSupervisor] = useState(false)
  const [form] = Form.useForm()

  // Watch isSelf field to show/hide supervisor
  const isSelf = Form.useWatch('isSelf', form)

  useEffect(() => {
    setShowSupervisor(!!isSelf)
  }, [isSelf])

  // Open edit drawer
  const openEdit = useCallback(
    (author: Author) => {
      setSelectedAuthor(author)
      form.setFieldsValue({
        name: author.name,
        nameEn: author.nameEn,
        title: author.title,
        titleEn: author.titleEn,
        researchArea: author.researchArea,
        researchAreaEn: author.researchAreaEn,
        department: author.department,
        departmentEn: author.departmentEn,
        affiliation: author.affiliation,
        affiliationEn: author.affiliationEn,
        country: author.country,
        countryEn: author.countryEn,
        email: author.email,
        phone: author.phone,
        orcid: author.orcid,
        researcherId: author.researcherId,
        scopusId: author.scopusId,
        isCorresponding: author.isCorresponding,
        isSelf: author.isSelf,
        supervisor: author.supervisor,
        contributionRoles: author.contributionRoles || [],
        notes: author.notes
      })
      setShowSupervisor(author.isSelf)
      setEditDrawer(true)
    },
    [form]
  )

  // Create author
  const handleCreate = useCallback(async () => {
    if (!id) return
    try {
      const values = await form.validateFields()
      const author: Author = {
        id: uuid(),
        projectId: id,
        name: values.name,
        nameEn: values.nameEn || '',
        title: values.title || '',
        titleEn: values.titleEn || '',
        researchArea: values.researchArea || '',
        researchAreaEn: values.researchAreaEn || '',
        department: values.department || '',
        departmentEn: values.departmentEn || '',
        affiliation: values.affiliation || '',
        affiliationEn: values.affiliationEn || '',
        country: values.country || '',
        countryEn: values.countryEn || '',
        email: values.email || '',
        phone: values.phone || '',
        orcid: values.orcid || '',
        researcherId: values.researcherId || '',
        scopusId: values.scopusId || '',
        isCorresponding: values.isCorresponding || false,
        isSelf: values.isSelf || false,
        supervisor: values.isSelf ? values.supervisor || '' : '',
        contributionRoles: values.contributionRoles || [],
        notes: values.notes || '',
        orderIndex: (authors?.length || 0) + 1
      }
      await db.authors.add(author)
      setCreateOpen(false)
      form.resetFields()
      message.success(t('authors.created', '添加成功'))
    } catch (error) {
      console.error('Failed to create author:', error)
    }
  }, [id, form, authors?.length, t])

  // Update author
  const handleUpdate = useCallback(async () => {
    if (!selectedAuthor) return
    try {
      const values = await form.validateFields()
      await db.authors.update(selectedAuthor.id, {
        name: values.name,
        nameEn: values.nameEn || '',
        title: values.title || '',
        titleEn: values.titleEn || '',
        researchArea: values.researchArea || '',
        researchAreaEn: values.researchAreaEn || '',
        department: values.department || '',
        departmentEn: values.departmentEn || '',
        affiliation: values.affiliation || '',
        affiliationEn: values.affiliationEn || '',
        country: values.country || '',
        countryEn: values.countryEn || '',
        email: values.email || '',
        phone: values.phone || '',
        orcid: values.orcid || '',
        researcherId: values.researcherId || '',
        scopusId: values.scopusId || '',
        isCorresponding: values.isCorresponding || false,
        isSelf: values.isSelf || false,
        supervisor: values.isSelf ? values.supervisor || '' : '',
        contributionRoles: values.contributionRoles || [],
        notes: values.notes || ''
      })
      setEditDrawer(false)
      setSelectedAuthor(null)
      form.resetFields()
      setShowSupervisor(false)
      message.success(t('common.saved', '已保存'))
    } catch (error) {
      console.error('Failed to update author:', error)
    }
  }, [selectedAuthor, form, t])

  // Delete author
  const handleDelete = useCallback(
    async (authorId: string) => {
      await db.authors.delete(authorId)
      message.success(t('common.deleted', '已删除'))
    },
    [t]
  )

  // Move author up/down
  const handleMove = useCallback(
    async (authorId: string, direction: 'up' | 'down') => {
      if (!authors) return
      const idx = authors.findIndex((a) => a.id === authorId)
      if (idx === -1) return
      if (direction === 'up' && idx === 0) return
      if (direction === 'down' && idx === authors.length - 1) return

      const swapIdx = direction === 'up' ? idx - 1 : idx + 1
      const current = authors[idx]
      const swap = authors[swapIdx]

      await db.transaction('rw', db.authors, async () => {
        await db.authors.update(current.id, { orderIndex: swap.orderIndex })
        await db.authors.update(swap.id, { orderIndex: current.orderIndex })
      })
    },
    [authors]
  )

  // Get self author for PPT integration
  const selfAuthor = authors?.find((a) => a.isSelf)

  // Table columns
  const columns = [
    {
      title: '#',
      dataIndex: 'orderIndex',
      key: 'orderIndex',
      width: 50,
      render: (idx: number, record: Author) => (
        <OrderCell>
          <span>{idx}</span>
          <OrderButtons className="order-buttons">
            <button onClick={() => handleMove(record.id, 'up')}>↑</button>
            <button onClick={() => handleMove(record.id, 'down')}>↓</button>
          </OrderButtons>
        </OrderCell>
      )
    },
    {
      title: t('authors.name', '姓名'),
      dataIndex: 'name',
      key: 'name',
      render: (name: string, record: Author) => (
        <NameCell>
          <span>{name}</span>
          {record.isSelf && (
            <Tag icon={<UserCheck size={10} />} color="green">
              {t('authors.self', '本人')}
            </Tag>
          )}
        </NameCell>
      )
    },
    {
      title: t('authors.title', '职称'),
      dataIndex: 'title',
      key: 'title',
      width: 100,
      ellipsis: true
    },
    {
      title: t('authors.affiliation', '单位'),
      dataIndex: 'affiliation',
      key: 'affiliation',
      ellipsis: true,
      render: (_: string, record: Author) => (
        <span>
          {record.department && `${record.department}, `}
          {record.affiliation}
        </span>
      )
    },
    {
      title: t('authors.email', '邮箱'),
      dataIndex: 'email',
      key: 'email',
      ellipsis: true
    },
    {
      title: t('authors.corresponding', '通讯'),
      dataIndex: 'isCorresponding',
      key: 'isCorresponding',
      width: 70,
      render: (v: boolean) =>
        v ? (
          <Tag icon={<Star size={10} />} color="gold">
            {t('common.yes', '是')}
          </Tag>
        ) : null
    },
    {
      title: '',
      key: 'actions',
      width: 80,
      render: (_: unknown, record: Author) => (
        <Space>
          <Tooltip title={t('common.edit', '编辑')}>
            <Button type="text" size="small" icon={<PencilSimple size={14} />} onClick={() => openEdit(record)} />
          </Tooltip>
          <Popconfirm title={t('common.delete_confirm', '确定删除?')} onConfirm={() => handleDelete(record.id)}>
            <Button type="text" size="small" danger icon={<Trash size={14} />} />
          </Popconfirm>
        </Space>
      )
    }
  ]

  // Author form fields (plain JSX, not a component, to avoid remount on parent re-render)
  const authorFormFields = (
    <>
      {/* 基本信息 */}
      <Collapse
        defaultActiveKey={['basic', 'affiliation']}
        ghost
        items={[
          {
            key: 'basic',
            label: t('authors.basicInfo', '基本信息'),
            children: (
              <>
                <FormRow className="author-create-form-row">
                  <Form.Item
                    name="name"
                    label={t('authors.name', '姓名')}
                    rules={[{ required: true, message: t('authors.nameRequired', '请输入姓名') }]}
                    style={{ flex: 1 }}>
                    <Input placeholder={t('authors.namePlaceholder', '张三')} />
                  </Form.Item>
                  <Form.Item name="nameEn" label={t('authors.nameEn', '英文名')} style={{ flex: 1 }}>
                    <Input placeholder={t('authors.nameEnPlaceholder', 'San Zhang')} />
                  </Form.Item>
                </FormRow>
                <FormRow className="author-create-form-row">
                  <Form.Item name="title" label={t('authors.title', '职称')} style={{ flex: 1 }}>
                    <Select
                      allowClear
                      showSearch
                      placeholder={t('authors.titlePlaceholder', '选择或输入职称')}
                      options={TITLE_OPTIONS}
                      mode="tags"
                      maxCount={1}
                    />
                  </Form.Item>
                  <Form.Item name="titleEn" label={t('authors.titleEn', '英文职称')} style={{ flex: 1 }}>
                    <Input placeholder="Professor / PhD Student" />
                  </Form.Item>
                </FormRow>
                <FormRow className="author-create-form-row">
                  <Form.Item name="researchArea" label={t('authors.researchArea', '研究方向')} style={{ flex: 1 }}>
                    <Input placeholder={t('authors.researchAreaPlaceholder', '机器学习、计算机视觉')} />
                  </Form.Item>
                  <Form.Item
                    name="researchAreaEn"
                    label={t('authors.researchAreaEn', '英文研究方向')}
                    style={{ flex: 1 }}>
                    <Input placeholder="Machine Learning, Computer Vision" />
                  </Form.Item>
                </FormRow>
              </>
            )
          },
          {
            key: 'affiliation',
            label: t('authors.affiliationInfo', '单位信息'),
            children: (
              <>
                <FormRow className="author-create-form-row">
                  <Form.Item name="department" label={t('authors.department', '院系/部门')} style={{ flex: 1 }}>
                    <Input placeholder={t('authors.departmentPlaceholder', '计算机科学与技术学院')} />
                  </Form.Item>
                  <Form.Item name="departmentEn" label={t('authors.departmentEn', '英文院系')} style={{ flex: 1 }}>
                    <Input placeholder="School of Computer Science" />
                  </Form.Item>
                </FormRow>
                <FormRow className="author-create-form-row">
                  <Form.Item
                    name="affiliation"
                    label={t('authors.affiliation', '单位')}
                    rules={[{ required: true, message: t('authors.affiliationRequired', '请填写单位') }]}
                    style={{ flex: 1 }}>
                    <Input placeholder={t('authors.affiliationPlaceholder', '某某大学')} />
                  </Form.Item>
                  <Form.Item name="affiliationEn" label={t('authors.affiliationEn', '英文单位')} style={{ flex: 1 }}>
                    <Input placeholder={t('authors.affiliationEnPlaceholder', 'University of ...')} />
                  </Form.Item>
                </FormRow>
                <FormRow className="author-create-form-row">
                  <Form.Item
                    name="country"
                    label={t('authors.country', '国家')}
                    rules={[{ required: true, message: t('authors.countryRequired', '请填写国家') }]}
                    style={{ flex: 1 }}>
                    <Input placeholder={t('authors.countryPlaceholder', '中国')} />
                  </Form.Item>
                  <Form.Item name="countryEn" label={t('authors.countryEn', '英文国家')} style={{ flex: 1 }}>
                    <Input placeholder="China" />
                  </Form.Item>
                </FormRow>
              </>
            )
          },
          {
            key: 'contact',
            label: t('authors.contactInfo', '联系方式'),
            children: (
              <>
                <FormRow className="author-create-form-row">
                  <Form.Item name="email" label={t('authors.email', '邮箱')} style={{ flex: 1 }}>
                    <Input placeholder="email@example.com" />
                  </Form.Item>
                  <Form.Item name="phone" label={t('authors.phone', '电话')} style={{ flex: 1 }}>
                    <Input placeholder="+86 138-xxxx-xxxx" />
                  </Form.Item>
                </FormRow>
              </>
            )
          },
          {
            key: 'ids',
            label: t('authors.academicIds', '学术ID'),
            children: (
              <>
                <FormRow className="author-create-form-row">
                  <Form.Item name="orcid" label="ORCID" style={{ flex: 1 }}>
                    <Input placeholder="0000-0000-0000-0000" />
                  </Form.Item>
                  <Form.Item name="researcherId" label="ResearcherID" style={{ flex: 1 }}>
                    <Input placeholder="A-1234-5678" />
                  </Form.Item>
                </FormRow>
                <Form.Item name="scopusId" label="Scopus Author ID">
                  <Input placeholder="12345678900" />
                </Form.Item>
              </>
            )
          },
          {
            key: 'contribution',
            label: t('authors.contribution', '贡献声明'),
            children: (
              <>
                <Form.Item
                  name="contributionRoles"
                  label={t('authors.creditRoles', 'CRediT 作者贡献')}
                  extra={t('authors.creditRolesHint', '选择该作者在本研究中的贡献角色')}>
                  <Select
                    mode="multiple"
                    allowClear
                    placeholder={t('authors.selectRoles', '选择贡献角色')}
                    options={CREDIT_ROLES}
                    maxTagCount="responsive"
                  />
                </Form.Item>
                <Form.Item name="notes" label={t('authors.notes', '备注')}>
                  <Input.TextArea rows={2} placeholder={t('authors.notesPlaceholder', '其他说明...')} />
                </Form.Item>
              </>
            )
          },
          {
            key: 'role',
            label: t('authors.roleSettings', '角色设置'),
            children: (
              <>
                <FormRow className="author-create-form-row author-create-checkbox-row">
                  <Form.Item name="isCorresponding" valuePropName="checked">
                    <Checkbox>
                      <Star size={12} style={{ marginRight: 4 }} />
                      {t('authors.isCorresponding', '通讯作者')}
                    </Checkbox>
                  </Form.Item>
                  <Form.Item name="isSelf" valuePropName="checked">
                    <Checkbox>
                      <UserCheck size={12} style={{ marginRight: 4 }} />
                      {t('authors.isSelf', '本人')}
                    </Checkbox>
                  </Form.Item>
                </FormRow>
                <Form.Item
                  name="supervisor"
                  label={t('authors.supervisor', '导师')}
                  extra={t('authors.supervisorHint', '勾选本人后可填写导师姓名，用于PPT汇报联动')}
                  style={{ display: showSupervisor ? 'block' : 'none' }}>
                  <Input placeholder={t('authors.supervisorPlaceholder', '李教授')} />
                </Form.Item>
              </>
            )
          }
        ]}
      />
    </>
  )

  return (
    <Container>
      <Header>
        <h3 style={{ margin: 0 }}>{t('projects.modules.authors', '作者列表')}</h3>
        <Button
          type="primary"
          icon={<Plus size={14} />}
          data-tour="authors-add-btn"
          onClick={() => {
            form.resetFields()
            setShowSupervisor(false)
            setCreateOpen(true)
          }}>
          {t('authors.add', '添加作者')}
        </Button>
      </Header>

      {selfAuthor && (
        <SelfInfoCard>
          <SelfInfoTitle>
            <UserCheck size={14} />
            {t('authors.pptInfo', 'PPT汇报信息')}
          </SelfInfoTitle>
          <SelfInfoContent>
            <SelfInfoRow>
              <span>
                <strong>{t('authors.reporter', '汇报人')}:</strong> {selfAuthor.name}
                {selfAuthor.nameEn && ` (${selfAuthor.nameEn})`}
              </span>
              {selfAuthor.title && (
                <span>
                  <strong>{t('authors.title', '职称')}:</strong> {selfAuthor.title}
                </span>
              )}
            </SelfInfoRow>
            <SelfInfoRow>
              {selfAuthor.affiliation && (
                <span>
                  <strong>{t('authors.affiliation', '单位')}:</strong>
                  {selfAuthor.department && ` ${selfAuthor.department},`} {selfAuthor.affiliation}
                </span>
              )}
              {selfAuthor.supervisor && (
                <span>
                  <strong>{t('authors.supervisorLabel', '导师')}:</strong> {selfAuthor.supervisor}
                </span>
              )}
            </SelfInfoRow>
            {selfAuthor.researchArea && (
              <SelfInfoRow>
                <span>
                  <strong>{t('authors.researchArea', '研究方向')}:</strong> {selfAuthor.researchArea}
                </span>
              </SelfInfoRow>
            )}
          </SelfInfoContent>
        </SelfInfoCard>
      )}

      <AuthorsTableWrap data-tour="authors-table">
        <Table
          dataSource={authors || []}
          columns={columns}
          rowKey="id"
          size="small"
          pagination={false}
          locale={{
            emptyText: (
              <Empty
                image={<EmptyStateIllustration name="authors" height={84} />}
                styles={{ image: { height: 'auto', display: 'flex', justifyContent: 'center' } }}
                description={t('authors.empty', '暂无作者')}
              />
            )
          }}
        />
      </AuthorsTableWrap>

      {/* Create Modal */}
      <CreateAuthorModal
        title={
          <CreateAuthorModalHeader>
            <CreateAuthorModalIconWrap>
              <Plus size={18} />
            </CreateAuthorModalIconWrap>
            <CreateAuthorModalTitleGroup>
              <CreateAuthorModalTitle>{t('authors.add', '添加作者')}</CreateAuthorModalTitle>
              <CreateAuthorModalSubtitle>
                {t(
                  'tour.authors.addBtn.description',
                  '点击这里添加论文作者，支持中英文姓名、单位、邮箱、ORCID 等完整信息。'
                )}
              </CreateAuthorModalSubtitle>
            </CreateAuthorModalTitleGroup>
          </CreateAuthorModalHeader>
        }
        open={createOpen}
        onOk={handleCreate}
        onCancel={() => {
          setCreateOpen(false)
          form.resetFields()
          setShowSupervisor(false)
        }}
        width={700}>
        <CreateAuthorModalBody>
          <CreateAuthorFormShell>
            <Form form={form} layout="vertical" className="author-create-form">
              {authorFormFields}
            </Form>
          </CreateAuthorFormShell>
        </CreateAuthorModalBody>
      </CreateAuthorModal>

      {/* Edit Drawer */}
      <EditAuthorDrawer
        title={t('authors.edit', '编辑作者')}
        open={editDrawer}
        onClose={() => {
          setEditDrawer(false)
          setSelectedAuthor(null)
          form.resetFields()
          setShowSupervisor(false)
        }}
        width={580}
        extra={
          <Space>
            <Button
              onClick={() => {
                setEditDrawer(false)
                setSelectedAuthor(null)
                form.resetFields()
                setShowSupervisor(false)
              }}>
              {t('common.cancel', '取消')}
            </Button>
            <Button type="primary" onClick={handleUpdate}>
              {t('common.save', '保存')}
            </Button>
          </Space>
        }>
        <CreateAuthorFormShell>
          <Form form={form} layout="vertical" className="author-create-form">
            {authorFormFields}
          </Form>
        </CreateAuthorFormShell>
      </EditAuthorDrawer>
    </Container>
  )
}

const Container = styled.div`
  display: flex; flex-direction: column; flex: 1; padding: 20px; overflow-y: auto;
`

const authorFormThemeVars = css`
  --authors-create-modal-surface:
    radial-gradient(circle at top right, color-mix(in srgb, var(--color-primary) 6%, transparent) 0%, transparent 36%),
    linear-gradient(
      180deg,
      color-mix(in srgb, var(--color-background) 98%, #f4f6f1 2%) 0%,
      color-mix(in srgb, var(--color-background-soft) 82%, #edf1ea 18%) 100%
    );
  --authors-create-modal-shell-bg: color-mix(in srgb, var(--color-background) 94%, #eef2eb 6%);
  --authors-create-modal-shell-border: color-mix(in srgb, var(--color-border) 84%, rgba(15, 23, 42, 0.06) 16%);
  --authors-create-modal-field-bg: #fff;
  --authors-create-modal-field-border: color-mix(in srgb, var(--color-border) 88%, rgba(15, 23, 42, 0.08) 12%);
  --authors-create-modal-panel-bg: linear-gradient(180deg, #ffffff 0%, #fbfdf9 100%);
  --authors-create-modal-panel-header-bg: linear-gradient(180deg, #eef5ea 0%, #e7f0e3 100%);
  --authors-create-modal-panel-header-active-bg: linear-gradient(180deg, #e5efe0 0%, #dde8d8 100%);
  --authors-create-modal-panel-accent: color-mix(in srgb, var(--color-primary) 36%, #bfd0bc 64%);
  --authors-create-modal-close-bg: rgba(255, 255, 255, 0.94);
  --authors-create-modal-close-hover-bg: #f3f6f2;
  --authors-create-modal-close-border: color-mix(in srgb, var(--color-border) 84%, rgba(15, 23, 42, 0.08) 16%);
  --authors-create-modal-footer-bg: linear-gradient(180deg, rgba(255, 255, 255, 0) 0%, rgba(240, 243, 237, 0.88) 100%);
  --authors-create-modal-muted-text: color-mix(in srgb, var(--color-text) 72%, var(--color-text-2) 28%);
  --authors-create-modal-subtle-text: color-mix(in srgb, var(--color-text-2) 78%, var(--color-text-3) 22%);
  --authors-create-modal-placeholder-text: rgba(15, 23, 42, 0.28);

  [theme-mode='dark'] & {
    --authors-create-modal-surface:
      radial-gradient(circle at top center, rgba(255, 255, 255, 0.03) 0%, transparent 40%),
      radial-gradient(circle at top right, rgba(34, 197, 94, 0.04) 0%, transparent 28%),
      linear-gradient(
        180deg,
        rgba(34, 39, 46, 0.985) 0%,
        rgba(27, 32, 38, 0.995) 100%
      );
    --authors-create-modal-shell-bg: rgba(40, 46, 53, 0.62);
    --authors-create-modal-shell-border: rgba(148, 163, 184, 0.18);
    --authors-create-modal-field-bg: rgba(46, 52, 60, 0.96);
    --authors-create-modal-field-border: rgba(148, 163, 184, 0.22);
    --authors-create-modal-panel-bg: linear-gradient(180deg, rgba(58, 64, 72, 0.92) 0%, rgba(51, 57, 64, 0.96) 100%);
    --authors-create-modal-panel-header-bg: linear-gradient(180deg, rgba(76, 84, 81, 0.94) 0%, rgba(67, 75, 73, 0.96) 100%);
    --authors-create-modal-panel-header-active-bg:
      linear-gradient(180deg, rgba(84, 94, 87, 0.98) 0%, rgba(72, 81, 77, 0.98) 100%);
    --authors-create-modal-panel-accent: rgba(134, 239, 172, 0.42);
    --authors-create-modal-close-bg: rgba(255, 255, 255, 0.08);
    --authors-create-modal-close-hover-bg: rgba(255, 255, 255, 0.14);
    --authors-create-modal-close-border: rgba(148, 163, 184, 0.22);
    --authors-create-modal-footer-bg: linear-gradient(180deg, rgba(15, 23, 42, 0) 0%, rgba(18, 22, 27, 0.7) 100%);
    --authors-create-modal-muted-text: rgba(226, 232, 240, 0.82);
    --authors-create-modal-subtle-text: rgba(203, 213, 225, 0.66);
    --authors-create-modal-placeholder-text: rgba(203, 213, 225, 0.4);
  }
`

const authorFormCoreStyles = css`
  .author-create-form { display: flex; flex-direction: column; }

  .author-create-form .ant-collapse { display: flex; flex-direction: column; gap: 12px; background: transparent; }

  .author-create-form.ant-form .ant-collapse > .ant-collapse-item {
    overflow: hidden; border: 1px solid var(--authors-create-modal-shell-border); border-radius: 18px;
    background: var(--authors-create-modal-panel-bg);
    box-shadow:
      0 16px 30px rgba(15, 23, 42, 0.08),
      inset 0 1px 0 color-mix(in srgb, rgba(255, 255, 255, 0.22) 72%, transparent 28%);
  }

  .author-create-form.ant-form .ant-collapse > .ant-collapse-item.ant-collapse-item-active {
    border-color: color-mix(in srgb, var(--authors-create-modal-shell-border) 70%, var(--authors-create-modal-panel-accent) 30%);
  }

  [theme-mode='dark'] & .author-create-form.ant-form .ant-collapse > .ant-collapse-item {
    border-color: rgba(148, 163, 184, 0.18);
    box-shadow: 0 18px 34px rgba(0, 0, 0, 0.22), inset 0 1px 0 rgba(255, 255, 255, 0.04);
  }

  .author-create-form.ant-form .ant-collapse > .ant-collapse-item > .ant-collapse-header {
    position: relative; align-items: center !important; padding: 16px 18px !important; font-size: 14px;
    font-weight: 700; color: var(--color-text); background: var(--authors-create-modal-panel-header-bg);
    box-shadow: inset 0 -1px 0 color-mix(in srgb, var(--authors-create-modal-shell-border) 88%, transparent 12%);
    letter-spacing: 0.01em;
  }

  .author-create-form.ant-form .ant-collapse > .ant-collapse-item.ant-collapse-item-active > .ant-collapse-header {
    background: var(--authors-create-modal-panel-header-active-bg);
    box-shadow: inset 0 -1px 0 color-mix(in srgb, var(--authors-create-modal-shell-border) 76%, transparent 24%);
  }

  .author-create-form.ant-form .ant-collapse-arrow { color: var(--authors-create-modal-muted-text); font-size: 12px; }

  .author-create-form.ant-form .ant-collapse-content {
    border-top: 1px solid color-mix(in srgb, var(--authors-create-modal-shell-border) 94%, transparent 6%);
    background: linear-gradient(
      180deg,
      color-mix(in srgb, var(--authors-create-modal-panel-bg) 94%, rgba(255, 255, 255, 0.06) 6%) 0%,
      var(--authors-create-modal-panel-bg) 100%
    );
  }

  .author-create-form.ant-form .ant-collapse-content-box { padding: 18px !important; }

  .author-create-form .author-create-form-row { gap: 14px; margin-bottom: 2px; }

  .author-create-form .author-create-checkbox-row { gap: 12px; flex-wrap: wrap; }

  .author-create-form .ant-form-item { margin-bottom: 16px; }

  .author-create-form .ant-form-item:last-child { margin-bottom: 0; }

  .author-create-form .ant-form-item-label { padding-bottom: 8px; }

  .author-create-form .ant-form-item-label > label { font-size: 13px; font-weight: 700; color: var(--color-text); }

  .author-create-form .ant-form-item-label > label.ant-form-item-required::before { color: #ff7a7c; }

  .author-create-form .ant-form-item-extra {
    margin-top: 8px; font-size: 12px; line-height: 1.5; color: var(--authors-create-modal-muted-text);
  }

  .author-create-form .ant-input,
  .author-create-form textarea.ant-input,
  .author-create-form .ant-select-selector {
    border-radius: 14px !important; border-color: var(--authors-create-modal-field-border) !important;
    background: var(--authors-create-modal-field-bg) !important; color: var(--color-text) !important;
    box-shadow: none !important;
    transition: border-color 0.18s ease, box-shadow 0.18s ease, background 0.18s ease;
  }

  .author-create-form .ant-input::placeholder,
  .author-create-form textarea.ant-input::placeholder,
  .author-create-form .ant-select-selection-placeholder {
    color: var(--authors-create-modal-placeholder-text) !important;
    -webkit-text-fill-color: var(--authors-create-modal-placeholder-text);
  }

  .author-create-form .ant-input,
  .author-create-form .ant-select-selector { min-height: 44px; padding-inline: 14px !important; }

  .author-create-form textarea.ant-input { min-height: 96px; padding: 12px 14px; }

  .author-create-form .ant-select-single .ant-select-selector { display: flex; align-items: center; }

  .author-create-form .ant-select-multiple .ant-select-selector { padding-block: 7px !important; }

  .author-create-form .ant-select-selection-item { color: var(--color-text) !important; }

  .author-create-form .ant-select-selection-search-input,
  .author-create-form .ant-input,
  .author-create-form textarea.ant-input {
    color: var(--color-text) !important; -webkit-text-fill-color: var(--color-text);
  }

  .author-create-form .ant-select-arrow { color: var(--authors-create-modal-muted-text); }

  .author-create-form .ant-input:hover,
  .author-create-form textarea.ant-input:hover,
  .author-create-form .ant-select:hover .ant-select-selector {
    border-color: color-mix(in srgb, var(--color-primary) 54%, var(--authors-create-modal-field-border) 46%) !important;
    background: color-mix(in srgb, var(--authors-create-modal-field-bg) 96%, #f8faf8 4%) !important;
  }

  [theme-mode='dark'] & .author-create-form .ant-input:hover,
  [theme-mode='dark'] & .author-create-form textarea.ant-input:hover,
  [theme-mode='dark'] & .author-create-form .ant-select:hover .ant-select-selector {
    background: rgba(53, 60, 69, 0.98) !important;
  }

  .author-create-form .ant-input:focus,
  .author-create-form .ant-input-focused,
  .author-create-form textarea.ant-input:focus,
  .author-create-form .ant-select-focused .ant-select-selector,
  .author-create-form .ant-select-open .ant-select-selector {
    border-color: var(--color-primary) !important;
    background: color-mix(in srgb, var(--authors-create-modal-field-bg) 92%, #f7faf7 8%) !important;
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-primary) 12%, transparent) !important;
  }

  [theme-mode='dark'] & .author-create-form .ant-input:focus,
  [theme-mode='dark'] & .author-create-form .ant-input-focused,
  [theme-mode='dark'] & .author-create-form textarea.ant-input:focus,
  [theme-mode='dark'] & .author-create-form .ant-select-focused .ant-select-selector,
  [theme-mode='dark'] & .author-create-form .ant-select-open .ant-select-selector {
    background: rgba(58, 66, 76, 0.98) !important; box-shadow: 0 0 0 3px rgba(34, 197, 94, 0.12) !important;
  }

  .author-create-form .ant-checkbox-wrapper {
    display: inline-flex; align-items: center; min-height: 42px; padding: 0 14px; border-radius: 12px;
    border: 1px solid var(--authors-create-modal-field-border);
    background: var(--authors-create-modal-field-bg); color: var(--color-text);
    transition: border-color 0.18s ease, background 0.18s ease;
  }

  .author-create-form .ant-checkbox-wrapper:hover {
    border-color: color-mix(in srgb, var(--color-primary) 54%, var(--authors-create-modal-field-border) 46%);
    background: color-mix(in srgb, var(--authors-create-modal-field-bg) 84%, var(--color-primary-mute) 16%);
  }

  [theme-mode='dark'] & .author-create-form .ant-checkbox-wrapper:hover { background: rgba(58, 66, 76, 0.96); }

  .author-create-form .ant-checkbox-checked + span,
  .author-create-form .ant-checkbox-wrapper-checked { color: var(--color-text); }

  .ant-btn { height: 40px; padding: 0 18px; border-radius: 12px; font-weight: 600; box-shadow: none; }

  .ant-btn-default {
    border-color: var(--authors-create-modal-field-border); background: var(--authors-create-modal-field-bg);
    color: var(--color-text); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.4);
  }

  [theme-mode='dark'] & .ant-btn-default { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.04); }

  [theme-mode='dark'] & .ant-btn-default:hover {
    border-color: rgba(148, 163, 184, 0.24); background: rgba(255, 255, 255, 0.08);
  }

  .ant-btn-default:hover {
    border-color: var(--color-primary-soft);
    background: color-mix(in srgb, var(--authors-create-modal-field-bg) 76%, var(--color-primary-mute) 24%);
    color: var(--color-text);
  }

  .ant-btn-primary {
    border: none; color: #fff;
    background: linear-gradient( 135deg, var(--color-primary) 0%, color-mix(in srgb, var(--color-primary) 78%, white 22%) 100% );
    box-shadow: 0 12px 24px color-mix(in srgb, var(--color-primary) 18%, transparent);
  }

  .ant-btn-primary:hover { filter: saturate(1.04) brightness(1.02); }
`

const CreateAuthorModal = styled(Modal)`
  ${authorFormThemeVars}

  .ant-modal-mask { background: rgba(148, 163, 184, 0.34); backdrop-filter: blur(14px) saturate(112%); }

  [theme-mode='dark'] & .ant-modal-mask { background: rgba(2, 6, 23, 0.72); }

  .ant-modal-content {
    position: relative; padding: 0 !important; overflow: hidden; border-radius: 22px;
    background: var(--authors-create-modal-surface);
    border: 1px solid color-mix(in srgb, var(--authors-create-modal-shell-border) 78%, var(--color-primary) 22%);
    box-shadow: 0 24px 56px rgba(15, 23, 42, 0.18), 0 8px 22px rgba(15, 23, 42, 0.08), inset 0 1px 0 rgba(255, 255, 255, 0.54);
  }

  [theme-mode='dark'] & .ant-modal-content {
    border-color: rgba(148, 163, 184, 0.14);
    box-shadow: 0 28px 80px rgba(0, 0, 0, 0.56), 0 10px 26px rgba(0, 0, 0, 0.3), inset 0 1px 0 rgba(255, 255, 255, 0.05);
  }

  .ant-modal-content::before {
    content: ''; position: absolute; inset: 0; pointer-events: none;
    background:
      linear-gradient(180deg, rgba(255, 255, 255, 0.28) 0%, rgba(255, 255, 255, 0.06) 24%, transparent 40%),
      radial-gradient(circle at top right, color-mix(in srgb, var(--color-primary) 6%, transparent) 0%, transparent 48%);
  }

  [theme-mode='dark'] & .ant-modal-content::before {
    background:
      linear-gradient(180deg, rgba(255, 255, 255, 0.024) 0%, rgba(255, 255, 255, 0.006) 16%, transparent 28%),
      radial-gradient(circle at top right, rgba(255, 255, 255, 0.012) 0%, transparent 24%);
  }

  .ant-modal-header {
    padding: 22px 24px 0 !important; margin-bottom: 0 !important; border-bottom: none;
    background: transparent;
  }

  .ant-modal-body { padding: 18px 24px 0 !important; max-height: calc(78vh - 140px); overflow-y: auto; }

  .ant-modal-footer {
    display: flex; justify-content: flex-end; gap: 10px; margin-top: 0 !important;
    padding: 18px 24px 24px !important;
    border-top: 1px solid color-mix(in srgb, var(--authors-create-modal-shell-border) 72%, transparent);
    background: var(--authors-create-modal-footer-bg);
  }

  .ant-modal-close {
    top: 18px; inset-inline-end: 18px; width: 36px; height: 36px; border-radius: 12px;
    color: var(--authors-create-modal-subtle-text); background: var(--authors-create-modal-close-bg);
    border: 1px solid var(--authors-create-modal-close-border);
    box-shadow: 0 8px 18px rgba(15, 23, 42, 0.06), inset 0 1px 0 rgba(255, 255, 255, 0.56);
    transition: all 0.18s ease;
  }

  .ant-modal-close:hover {
    color: var(--color-text); background: var(--authors-create-modal-close-hover-bg);
    border-color: color-mix(in srgb, var(--authors-create-modal-close-border) 64%, var(--color-primary) 36%);
  }

  [theme-mode='dark'] & .ant-modal-close {
    box-shadow: 0 10px 24px rgba(0, 0, 0, 0.22), inset 0 1px 0 rgba(255, 255, 255, 0.04);
  }

  [theme-mode='dark'] & .ant-modal-close:hover { border-color: rgba(148, 163, 184, 0.22); }

  .ant-modal-close-x { display: inline-flex; align-items: center; justify-content: center; }

  ${authorFormCoreStyles}
`

const CreateAuthorModalHeader = styled.div`
  display: flex; align-items: flex-start; gap: 14px; padding-right: 28px;
`

const CreateAuthorModalIconWrap = styled.div`
  width: 42px; height: 42px; border-radius: 14px; display: flex; align-items: center; justify-content: center;
  color: var(--color-primary);
  background: color-mix(in srgb, var(--authors-create-modal-shell-bg) 82%, var(--color-primary-mute) 18%);
  border: 1px solid color-mix(in srgb, var(--authors-create-modal-shell-border) 74%, var(--color-primary) 26%);
  box-shadow: 0 10px 22px color-mix(in srgb, var(--color-primary) 10%, transparent), inset 0 1px 0 rgba(255, 255, 255, 0.56);

  [theme-mode='dark'] & {
    color: rgba(134, 239, 172, 0.88); background: rgba(41, 47, 55, 0.94);
    border-color: rgba(148, 163, 184, 0.18);
    box-shadow: 0 12px 28px rgba(0, 0, 0, 0.24), inset 0 1px 0 rgba(255, 255, 255, 0.04);
  }
`

const CreateAuthorModalTitleGroup = styled.div`
  display: flex; flex-direction: column; gap: 4px;
`

const CreateAuthorModalTitle = styled.div`
  font-size: 22px; font-weight: 700; line-height: 1.3; color: var(--color-text);
`

const CreateAuthorModalSubtitle = styled.div`
  font-size: 13px; line-height: 1.6; color: var(--authors-create-modal-muted-text);
`

const CreateAuthorModalBody = styled.div`
  display: flex; flex-direction: column;
`

const CreateAuthorFormShell = styled.div`
  padding: 18px; border-radius: 18px; background: var(--authors-create-modal-shell-bg);
  border: 1px solid color-mix(in srgb, var(--authors-create-modal-shell-border) 76%, transparent);
  box-shadow: none;

  [theme-mode='dark'] & { border-color: transparent; }
`

const EditAuthorDrawer = styled(Drawer)`
  ${authorFormThemeVars}

  .ant-drawer-mask { background: rgba(148, 163, 184, 0.32); backdrop-filter: blur(12px) saturate(112%); }

  [theme-mode='dark'] & .ant-drawer-mask { background: rgba(2, 6, 23, 0.62); }

  .ant-drawer-content {
    position: relative; background: var(--authors-create-modal-surface);
    border-inline-start: 1px solid color-mix(in srgb, var(--authors-create-modal-shell-border) 78%, var(--color-primary) 22%);
    box-shadow: -24px 0 56px rgba(15, 23, 42, 0.12), inset 0 1px 0 rgba(255, 255, 255, 0.26);
  }

  [theme-mode='dark'] & .ant-drawer-content {
    border-inline-start-color: rgba(148, 163, 184, 0.16);
    box-shadow: -28px 0 72px rgba(0, 0, 0, 0.44), inset 0 1px 0 rgba(255, 255, 255, 0.04);
  }

  .ant-drawer-content::before {
    content: ''; position: absolute; inset: 0; pointer-events: none;
    background:
      linear-gradient(180deg, rgba(255, 255, 255, 0.18) 0%, rgba(255, 255, 255, 0.04) 18%, transparent 32%),
      radial-gradient(circle at top right, color-mix(in srgb, var(--color-primary) 6%, transparent) 0%, transparent 42%);
  }

  [theme-mode='dark'] & .ant-drawer-content::before {
    background:
      linear-gradient(180deg, rgba(255, 255, 255, 0.035) 0%, rgba(255, 255, 255, 0.01) 18%, transparent 30%),
      radial-gradient(circle at top right, rgba(34, 197, 94, 0.06) 0%, transparent 36%);
  }

  .ant-drawer-header {
    padding: 20px 24px; background: transparent;
    border-bottom: 1px solid color-mix(in srgb, var(--authors-create-modal-shell-border) 72%, transparent);
  }

  .ant-drawer-header-title { align-items: center; }

  .ant-drawer-title { font-size: 20px; font-weight: 700; color: var(--color-text); }

  .ant-drawer-close {
    width: 36px; height: 36px; margin-inline-end: 12px; border-radius: 12px;
    color: var(--authors-create-modal-subtle-text); background: var(--authors-create-modal-close-bg);
    border: 1px solid var(--authors-create-modal-close-border);
    box-shadow: 0 8px 18px rgba(15, 23, 42, 0.06), inset 0 1px 0 rgba(255, 255, 255, 0.56);
    transition: all 0.18s ease;
  }

  .ant-drawer-close:hover {
    color: var(--color-text); background: var(--authors-create-modal-close-hover-bg);
    border-color: color-mix(in srgb, var(--authors-create-modal-close-border) 64%, var(--color-primary) 36%);
  }

  [theme-mode='dark'] & .ant-drawer-close {
    box-shadow: 0 10px 24px rgba(0, 0, 0, 0.24), inset 0 1px 0 rgba(255, 255, 255, 0.04);
  }

  .ant-drawer-body { padding: 18px 24px 24px; background: transparent; }

  .ant-drawer-extra { display: flex; gap: 10px; }

  ${authorFormCoreStyles}
`

const Header = styled.div`
  display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px;
`

const AuthorsTableWrap = styled.div`
  overflow: hidden; border-radius: 14px;
  border: 1px solid color-mix(in srgb, var(--color-border) 82%, transparent 18%);
  background: linear-gradient(
    180deg,
    color-mix(in srgb, var(--color-background) 96%, #f7faf7 4%) 0%,
    color-mix(in srgb, var(--color-background-soft) 88%, #eef3ef 12%) 100%
  );
  box-shadow: 0 12px 28px rgba(15, 23, 42, 0.04), inset 0 1px 0 rgba(255, 255, 255, 0.42);

  .ant-table-wrapper,
  .ant-table,
  .ant-table-container,
  .ant-table-content { background: transparent; }

  .ant-table { color: var(--color-text); }

  .ant-table-thead > tr > th {
    background: rgba(255, 255, 255, 0.56);
    border-bottom: 1px solid color-mix(in srgb, var(--color-border) 82%, transparent 18%);
    color: var(--color-text); font-weight: 700;
  }

  .ant-table-tbody > tr > td {
    background: transparent;
    border-bottom: 1px solid color-mix(in srgb, var(--color-border) 78%, transparent 22%);
  }

  .ant-table-tbody > tr:last-child > td { border-bottom: none; }

  .ant-table-tbody > tr.ant-table-row:hover > td {
    background: color-mix(in srgb, var(--color-primary-mute) 10%, var(--color-background) 90%);
  }

  .ant-table-placeholder,
  .ant-table-placeholder > td { background: transparent !important; }

  .ant-empty-description { color: var(--color-text-3); }

  [theme-mode='dark'] & {
    border-color: rgba(148, 163, 184, 0.16);
    background:
      radial-gradient(circle at top right, rgba(34, 197, 94, 0.05) 0%, transparent 30%),
      linear-gradient(180deg, rgba(40, 45, 52, 0.82) 0%, rgba(33, 38, 44, 0.9) 100%);
    box-shadow: 0 18px 34px rgba(0, 0, 0, 0.2), inset 0 1px 0 rgba(255, 255, 255, 0.04);
  }

  [theme-mode='dark'] & .ant-table-thead > tr > th {
    background: rgba(255, 255, 255, 0.035); border-bottom-color: rgba(148, 163, 184, 0.16);
    color: rgba(241, 245, 249, 0.92);
  }

  [theme-mode='dark'] & .ant-table-tbody > tr > td {
    background: rgba(255, 255, 255, 0.01); border-bottom-color: rgba(148, 163, 184, 0.12);
  }

  [theme-mode='dark'] & .ant-table-tbody > tr.ant-table-row:hover > td { background: rgba(255, 255, 255, 0.04); }
`

const SelfInfoCard = styled.div`
  padding: 14px 18px; margin-bottom: 16px;
  background:
    radial-gradient(circle at top right, color-mix(in srgb, var(--color-primary) 8%, transparent) 0%, transparent 32%),
    linear-gradient(
      135deg,
      color-mix(in srgb, var(--color-primary-bg) 94%, #f7faf6 6%) 0%,
      color-mix(in srgb, var(--color-background-soft) 86%, var(--color-primary-bg) 14%) 100%
    );
  border: 1px solid color-mix(in srgb, var(--color-primary) 62%, var(--color-border) 38%);
  border-radius: 14px;
  box-shadow: 0 10px 24px rgba(15, 23, 42, 0.05), inset 0 1px 0 rgba(255, 255, 255, 0.42);

  [theme-mode='dark'] & {
    background:
      radial-gradient(circle at top right, rgba(34, 197, 94, 0.08) 0%, transparent 32%),
      linear-gradient(135deg, rgba(39, 46, 41, 0.72) 0%, rgba(38, 44, 52, 0.78) 100%);
    border-color: rgba(74, 222, 128, 0.34);
    box-shadow: 0 14px 28px rgba(0, 0, 0, 0.18), inset 0 1px 0 rgba(255, 255, 255, 0.04);
  }
`

const SelfInfoTitle = styled.div`
  display: flex; align-items: center; gap: 8px; font-weight: 600; font-size: 13px;
  color: var(--color-primary); margin-bottom: 8px;

  [theme-mode='dark'] & { color: rgba(134, 239, 172, 0.9); }
`

const SelfInfoContent = styled.div`
  display: flex; flex-direction: column; gap: 8px; font-size: 13px; color: var(--color-text-2);

  [theme-mode='dark'] & { color: rgba(226, 232, 240, 0.8); }
`

const SelfInfoRow = styled.div`
  display: flex; gap: 24px; flex-wrap: wrap;
`

const FormRow = styled.div`
  display: flex; gap: 16px;
`

const OrderCell = styled.div`
  display: flex; align-items: center; gap: 4px;
  &:hover .order-buttons { opacity: 1; }
`

const OrderButtons = styled.div`
  display: flex; flex-direction: column; opacity: 0; transition: opacity 0.2s;
  button {
    background: none; border: none; padding: 0 2px; cursor: pointer; font-size: 10px;
    color: var(--color-text-3);
    &:hover { color: var(--color-primary); }
  }
`

const NameCell = styled.div`
  display: flex; align-items: center; gap: 8px;
`

export default AuthorsPage
