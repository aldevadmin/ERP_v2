import { useEffect, useState, type ReactNode } from 'react'
import { useParams } from 'react-router'
import { Alert, Button, Empty, Flex, Statistic, Table, Tag, Typography } from 'antd'
import { DownloadOutlined } from '@ant-design/icons'
import dayjs from 'dayjs'
import { ApiError } from '../../shared/api/http'
import SectionCard from '../../shared/components/SectionCard'
import { getDayReconciliation, listBoxingRecords, listPackingCorrections, listWorkCentreRecords } from './api'
import type {
  BoxingRecordRow,
  DayReconciliationRow,
  DayReconciliation,
  PackingCorrectionRow,
  WorkCentreRecordRow,
} from './types'

const { Title, Text } = Typography

/** Keeps a formatted number/date from ever line-wrapping mid-value (e.g.
 * "4,900" breaking into "4,90" / "0") inside a narrow fixed-width column.
 */
function NoWrap({ children }: { children: ReactNode }) {
  return <span style={{ whiteSpace: 'nowrap' }}>{children}</span>
}

/** One Job's own Sorting/Packing and Boxing activity — grouped so Job
 * ID/SKU/Customer (long, and identical across every row for this Job)
 * live once in the section header instead of a repeated, space-hungry
 * column, leaving Work Centre/Operators/quantities room to breathe.
 */
function JobSection({
  job,
  workCentreRecords,
  boxingRecords,
}: {
  job: DayReconciliationRow
  workCentreRecords: WorkCentreRecordRow[]
  boxingRecords: BoxingRecordRow[]
}) {
  return (
    <SectionCard style={{ marginBottom: 16 }}>
      <Flex justify="space-between" align="flex-start" wrap="wrap" gap={12} style={{ marginBottom: 16 }}>
        <div>
          <Text strong style={{ fontSize: 15, display: 'block' }}>
            {job.job_id ?? '—'}
          </Text>
          <Text type="secondary">
            {job.customer_sku_code} · {job.customer_name}
          </Text>
        </div>
        <Flex gap={32}>
          <Statistic
            title="Recorded (plates)"
            value={job.recorded_plates}
            valueStyle={{ fontSize: 18 }}
          />
          <Statistic title="Pouches" value={job.pouches_packed} valueStyle={{ fontSize: 18 }} />
          <Statistic title="Boxes" value={job.boxes_packed} valueStyle={{ fontSize: 18 }} />
        </Flex>
      </Flex>

      <Text strong style={{ display: 'block', marginBottom: 8 }}>
        Sorting / Counting / Pouching
      </Text>
      {workCentreRecords.length === 0 ? (
        <Empty description="Nothing recorded for this Job." style={{ margin: '16px 0' }} />
      ) : (
        <Table<WorkCentreRecordRow>
          rowKey="id"
          size="small"
          tableLayout="fixed"
          pagination={false}
          style={{ marginBottom: 20 }}
          columns={[
            { title: 'Work Centre', dataIndex: 'work_centre_name', width: 200 },
            {
              title: 'Good',
              dataIndex: 'packed_plates',
              width: 90,
              align: 'right',
              render: (v: number) => <NoWrap>{v.toLocaleString()}</NoWrap>,
            },
            {
              title: 'Standard',
              dataIndex: 'downgraded',
              width: 100,
              align: 'right',
              render: (v: number) => <NoWrap>{v.toLocaleString()}</NoWrap>,
            },
            {
              title: 'Scrap',
              dataIndex: 'rejected',
              width: 90,
              align: 'right',
              render: (v: number) => <NoWrap>{v.toLocaleString()}</NoWrap>,
            },
            {
              title: 'Pouches',
              dataIndex: 'pouches_packed',
              width: 100,
              align: 'right',
              render: (v: number) => <NoWrap>{v.toLocaleString()}</NoWrap>,
            },
            { title: 'Operators', dataIndex: 'operators', render: (o: string[]) => o.join(', ') || '—' },
            {
              title: 'Recorded At',
              dataIndex: 'created_at',
              width: 150,
              render: (v: string) => <NoWrap>{dayjs(v).format('DD MMM, HH:mm')}</NoWrap>,
            },
          ]}
          dataSource={workCentreRecords}
        />
      )}

      <Text strong style={{ display: 'block', marginBottom: 8 }}>
        Boxing
      </Text>
      {boxingRecords.length === 0 ? (
        <Empty description="Nothing boxed for this Job." style={{ margin: '16px 0' }} />
      ) : (
        <Table<BoxingRecordRow>
          rowKey="id"
          size="small"
          tableLayout="fixed"
          pagination={false}
          columns={[
            { title: 'Work Centre', dataIndex: 'work_centre_name', width: 200 },
            {
              title: 'Boxes Packed',
              dataIndex: 'boxes_packed',
              width: 130,
              align: 'right',
              render: (v: number) => <NoWrap>{v.toLocaleString()}</NoWrap>,
            },
            { title: 'Operators', dataIndex: 'operators', render: (o: string[]) => o.join(', ') || '—' },
            {
              title: 'Recorded At',
              dataIndex: 'created_at',
              width: 150,
              render: (v: string) => <NoWrap>{dayjs(v).format('DD MMM, HH:mm')}</NoWrap>,
            },
          ]}
          dataSource={boxingRecords}
        />
      )}
    </SectionCard>
  )
}

/** Standalone, printable report for one packing day — opened in its own
 * tab from the Transactions screen so it can be shared with management
 * as-is. "Download PDF" is today's browser print-to-PDF (`window.print`,
 * styled via the print rules below to hide the app chrome) rather than a
 * dedicated backend-rendered PDF — the fastest real way to get a working
 * download without a new export service; swap it out later if pixel-
 * perfect formatting is ever needed.
 */
export default function DayReportPage() {
  const { date } = useParams<{ date: string }>()
  const [reconciliation, setReconciliation] = useState<DayReconciliation | null>(null)
  const [workCentreRecords, setWorkCentreRecords] = useState<WorkCentreRecordRow[]>([])
  const [boxingRecords, setBoxingRecords] = useState<BoxingRecordRow[]>([])
  const [corrections, setCorrections] = useState<PackingCorrectionRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!date) return
    setLoading(true)
    setError(null)
    Promise.all([
      getDayReconciliation(date),
      listWorkCentreRecords(date),
      listBoxingRecords(date),
      listPackingCorrections(date),
    ])
      .then(([reconciliationData, wcRecords, boxRecords, correctionRows]) => {
        setReconciliation(reconciliationData)
        setWorkCentreRecords(wcRecords)
        setBoxingRecords(boxRecords)
        setCorrections(correctionRows)
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Could not load this report.'))
      .finally(() => setLoading(false))
  }, [date])

  const correctionsTotal = corrections.reduce((sum, c) => sum + c.boxes_adjustment, 0)
  const totals = {
    packedPlates: workCentreRecords.reduce((sum, r) => sum + r.packed_plates, 0),
    pouchesPacked: workCentreRecords.reduce((sum, r) => sum + r.pouches_packed, 0),
    boxesPacked: boxingRecords.reduce((sum, r) => sum + r.boxes_packed, 0) + correctionsTotal,
  }

  const jobs = reconciliation?.rows ?? []

  return (
    <div style={{ maxWidth: 1100, margin: '0 auto' }}>
      <style>{`
        @media print {
          .ant-layout-sider, .ant-layout-header, .no-print { display: none !important; }
          .ant-layout-content { padding: 0 !important; background: white !important; }
        }
      `}</style>

      <div
        className="no-print"
        style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 16 }}
      >
        <Button icon={<DownloadOutlined />} onClick={() => window.print()}>
          Download PDF
        </Button>
      </div>

      {error && <Alert type="error" title={error} showIcon style={{ marginBottom: 16 }} />}

      <SectionCard style={{ marginBottom: 16 }}>
        <Flex justify="space-between" align="flex-start" wrap="wrap" gap={16}>
          <div>
            <Title level={3} style={{ marginBottom: 4 }}>
              Packing Day Report
            </Title>
            <Text type="secondary" style={{ fontSize: 15 }}>
              {date ? dayjs(date).format('dddd, DD MMMM YYYY') : ''}
            </Text>
            <div style={{ marginTop: 8 }}>
              <Tag color={reconciliation?.already_closed ? 'green' : 'orange'}>
                {reconciliation?.already_closed ? 'Closed' : 'Pending'}
              </Tag>
            </div>
          </div>
          <Flex gap={32}>
            <Statistic title="Plates Recorded" value={totals.packedPlates} />
            <Statistic title="Pouches Packed" value={totals.pouchesPacked} />
            <Statistic title="Boxes Packed" value={totals.boxesPacked} />
          </Flex>
        </Flex>
      </SectionCard>

      {loading ? (
        <SectionCard>
          <Text type="secondary">Loading…</Text>
        </SectionCard>
      ) : jobs.length === 0 ? (
        <SectionCard>
          <Empty description="Nothing released to the packing floor on this date." />
        </SectionCard>
      ) : (
        jobs.map((job) => (
          <JobSection
            key={job.id}
            job={job}
            workCentreRecords={workCentreRecords.filter((r) => r.job_id === job.job_id)}
            boxingRecords={boxingRecords.filter((r) => r.job_id === job.job_id)}
          />
        ))
      )}

      {corrections.length > 0 && (
        <SectionCard title="Corrections">
          <Table<PackingCorrectionRow>
            rowKey="id"
            size="small"
            tableLayout="fixed"
            pagination={false}
            columns={[
              { title: 'Job ID', dataIndex: 'job_id', width: 200, ellipsis: true },
              { title: 'SKU', dataIndex: 'customer_sku_code', width: 100 },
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
              { title: 'Reason', dataIndex: 'reason' },
              { title: 'By', dataIndex: 'created_by_name', width: 140 },
              {
                title: 'Logged At',
                dataIndex: 'created_at',
                width: 150,
                render: (v: string) => <NoWrap>{dayjs(v).format('DD MMM, HH:mm')}</NoWrap>,
              },
            ]}
            dataSource={corrections}
          />
        </SectionCard>
      )}
    </div>
  )
}
