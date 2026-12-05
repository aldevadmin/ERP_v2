import { useEffect, useState } from 'react'
import { Alert, Button, Flex, Table, Tag, Tooltip, message } from 'antd'
import dayjs from 'dayjs'
import { ApiError } from '../../shared/api/http'
import SectionCard from '../../shared/components/SectionCard'
import AddPackingCorrectionModal from './AddPackingCorrectionModal'
import AllCorrectionsModal from './AllCorrectionsModal'
import CloseTodayModal from './CloseTodayModal'
import { getDayReconciliation, listPackingDays } from './api'
import type { DayReconciliation, PackingDay, PackingDayStatus } from './types'

const STATUS_COLORS: Record<PackingDayStatus, string> = {
  PENDING: 'orange',
  CLOSED: 'green',
}

/** Every date that's ever had Packing floor activity, newest first —
 * closed or still pending. Closing only ever happens in order (see
 * `services.close_pending_day`), so only the one PENDING date the
 * backend marks `closeable` gets an active "Close" button here; earlier
 * pending dates were already closed, later ones wait their turn. A
 * closed date's "View Report" opens the full, printable Day Report in a
 * new tab (`DayReportPage`) — Close stays a modal here since it's a
 * quick confirm-before-mutating action, not something to hand off as a
 * document.
 */
export default function TransactionsPage() {
  const [days, setDays] = useState<PackingDay[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [closeDetail, setCloseDetail] = useState<DayReconciliation | null>(null)
  const [closeModalOpen, setCloseModalOpen] = useState(false)
  const [loadingDate, setLoadingDate] = useState<string | null>(null)
  const [correctionDate, setCorrectionDate] = useState<string | null>(null)
  const [allCorrectionsOpen, setAllCorrectionsOpen] = useState(false)

  const loadDays = () => {
    setLoading(true)
    setError(null)
    listPackingDays()
      .then(setDays)
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Could not load transactions.'))
      .finally(() => setLoading(false))
  }

  useEffect(loadDays, [])

  const openCloseModal = (day: PackingDay) => {
    setLoadingDate(day.date)
    getDayReconciliation(day.date)
      .then((data) => {
        setCloseDetail(data)
        setCloseModalOpen(true)
      })
      .catch((err) =>
        message.error(err instanceof ApiError ? err.message : "Could not load this date's records."),
      )
      .finally(() => setLoadingDate(null))
  }

  const dismissCloseModal = () => {
    setCloseModalOpen(false)
    setCloseDetail(null)
  }

  return (
    <SectionCard
      title="Transactions"
      extra={<Button onClick={() => setAllCorrectionsOpen(true)}>View All Corrections</Button>}
    >
      {error && <Alert type="error" title={error} showIcon style={{ marginBottom: 16 }} />}
      <Table<PackingDay>
        rowKey="date"
        loading={loading}
        dataSource={days}
        pagination={false}
        locale={{ emptyText: 'No packing floor activity recorded yet.' }}
        columns={[
          {
            title: 'Date',
            dataIndex: 'date',
            render: (v: string) => dayjs(v).format('DD MMM YYYY'),
          },
          {
            title: 'Status',
            dataIndex: 'status',
            render: (status: PackingDayStatus) => (
              <Tag color={STATUS_COLORS[status]}>{status === 'CLOSED' ? 'Closed' : 'Pending'}</Tag>
            ),
          },
          {
            title: 'Plates',
            dataIndex: 'packed_plates',
            align: 'right',
            render: (v: number) => v.toLocaleString(),
          },
          {
            title: 'Pouches',
            dataIndex: 'pouches_packed',
            align: 'right',
            render: (v: number) => v.toLocaleString(),
          },
          {
            title: 'Boxes',
            dataIndex: 'boxes_packed',
            align: 'right',
            render: (v: number) => v.toLocaleString(),
          },
          {
            title: '',
            key: 'actions',
            render: (_, day) => {
              const isLoading = loadingDate === day.date
              if (day.status === 'CLOSED') {
                return (
                  <Flex gap={8}>
                    <Button size="small" href={`/packing/day-report/${day.date}`} target="_blank">
                      View Report
                    </Button>
                    <Button size="small" onClick={() => setCorrectionDate(day.date)}>
                      Add Correction
                    </Button>
                  </Flex>
                )
              }
              if (day.closeable) {
                return (
                  <Button size="small" type="primary" loading={isLoading} onClick={() => openCloseModal(day)}>
                    Close
                  </Button>
                )
              }
              return (
                <Tooltip title="Close earlier pending dates first.">
                  <Button size="small" disabled>
                    Close
                  </Button>
                </Tooltip>
              )
            },
          },
        ]}
      />

      <CloseTodayModal
        open={closeModalOpen}
        date={closeDetail?.date ?? null}
        rows={closeDetail?.rows ?? []}
        onClose={dismissCloseModal}
        onClosed={() => {
          dismissCloseModal()
          loadDays()
        }}
      />

      <AddPackingCorrectionModal
        open={correctionDate !== null}
        date={correctionDate}
        onClose={() => setCorrectionDate(null)}
        onApplied={() => {
          message.success('Correction applied.')
          setCorrectionDate(null)
          loadDays()
        }}
      />

      <AllCorrectionsModal open={allCorrectionsOpen} onClose={() => setAllCorrectionsOpen(false)} />
    </SectionCard>
  )
}
