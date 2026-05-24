import { Empty, Button } from 'antd'
import { ReloadOutlined } from '@ant-design/icons'

interface EmptyStateProps {
  description?: string
  onRefresh?: () => void
}

export default function EmptyState({ description = '暂无数据', onRefresh }: EmptyStateProps) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '40px 20px', gap: 12 }}>
      <Empty description={description} image={Empty.PRESENTED_IMAGE_SIMPLE} />
      {onRefresh && (
        <Button icon={<ReloadOutlined />} onClick={onRefresh} size="small">
          刷新重试
        </Button>
      )}
    </div>
  )
}
