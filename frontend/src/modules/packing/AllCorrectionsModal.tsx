import { useEffect, useState, type ReactNode } from 'react'
import { Modal, Table, Typography, message } from 'antd'
import dayjs from 'dayjs'
import { ApiError } from '../../shared/api/http'
import { listPackingCorrections } from './api'
import type { PackingCorrectionRow } from './types'

const { Text } = Typography

/** Keeps a formatted number/date from ever line-wrapping mid-value inside
 * a narrow fixed-width column — same helper as `DayReportPage`'s.
 */
function NoWrap({ children }: { children: ReactNode }) {
  return <span style={{ whiteSpace: 'nowrap' }}>{children}</span>
}

/** Every Boxing correction ever logged, newest first — a cross-day audit
 * log alongside the per-day one already shown on the Day Report (see
 * `services.apply_boxing_correction`). Read-only: corrections themselves
 * are never edited once applied.
 */
export default function AllCorrectionsModal({
  open,
  onClose,
}: {
  open: boolean
  onClose: () => void
}) {
  const [corrections, setCorrections] = useState<PackingCorrectionRow[]>([])
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (open) {
      setLoading(true)
      listPackingCorrections()
        .then(setCorrections)
        .catch((err) =>
          message.error(err instanceof ApiError ? err.message : 'Could not load corrections.'),
        )
        .finally(() => setLoading(false))
    }
  }, [open])

  return (
    <Modal title="All Corrections" open={open} onCancel={onClose} footer={null} width={1200}>
      <Table<PackingCorrectionRow>
        rowKey="id"
        size="small"
        tableLayout="fixed"
        loading={loading}
        dataSource={corrections}
        pagination={{ pageSize: 10 }}
        locale={{ emptyText: 'No corrections have been logged yet.' }}
        columns={[
          {
            title: 'Date',
            dataIndex: 'date',
            width: 100,
            render: (v: string) => <NoWrap>{dayjs(v).format('DD MMM YYYY')}</NoWrap>,
          },
          { title: 'Job ID', dataIndex: 'job_id', width: 200, ellipsis: true },
          { title: 'SKU', dataIndex: 'customer_sku_code', width: 90 },
          {
            title: 'Old Value',
            dataIndex: 'old_value',
            width: 90,
            align: 'right',
            render: (v: number) => <NoWrap>{v.toLocaleString()}</NoWrap>,
          },
          {
            title: 'Adjustment',
            dataIndex: 'boxes_adjustment',
            width: 100,
            align: 'right',
            render: (v: number) => (
              <NoWrap>
                <Text type={v < 0 ? 'danger' : 'success'} strong>
                  {v > 0 ? `+${v}` : v}
                </Text>
              </NoWrap>
            ),
          },
          {
            title: 'Revised Value',
            dataIndex: 'revised_value',
            width: 100,
            align: 'right',
            render: (v: number) => (
              <NoWrap>
                <Text strong>{v.toLocaleString()}</Text>
              </NoWrap>
            ),
          },
          { title: 'Reason', dataIndex: 'reason', width: 200, ellipsis: true },
          { title: 'By', dataIndex: 'created_by_name', width: 110 },
          {
            title: 'Logged At',
            dataIndex: 'created_at',
            width: 130,
            render: (v: string) => <NoWrap>{dayjs(v).format('DD MMM, HH:mm')}</NoWrap>,
          },
        ]}
      />
    </Modal>
  )
}
