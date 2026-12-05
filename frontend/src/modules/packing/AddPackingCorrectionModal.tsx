import { useEffect, useState } from 'react'
import { Alert, Descriptions, Form, Input, InputNumber, Modal, Select, Typography } from 'antd'
import { ApiError } from '../../shared/api/http'
import { createPackingCorrection, listPackingAllotments, listPackingCorrections } from './api'
import type { PackingAllotmentRow, PackingCorrectionRow } from './types'

const { Text } = Typography
const { TextArea } = Input

interface FormValues {
  allotment: number
  boxes_adjustment: number
  reason: string
}

/** Logs a signed adjustment against one Job's Boxing output for an
 * already-closed day — the only correction mechanism this module offers
 * (see `services.apply_boxing_correction`). Nothing about the original
 * record is edited; this also posts a real transaction to the Export
 * Order's own Packing tab, so the correction is visible there too.
 */
export default function AddPackingCorrectionModal({
  open,
  date,
  onClose,
  onApplied,
}: {
  open: boolean
  date: string | null
  onClose: () => void
  onApplied: () => void
}) {
  const [form] = Form.useForm<FormValues>()
  const [jobs, setJobs] = useState<PackingAllotmentRow[]>([])
  const [existingCorrections, setExistingCorrections] = useState<PackingCorrectionRow[]>([])
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (open && date) {
      form.resetFields()
      setError(null)
      listPackingAllotments({ status: 'RELEASED', date }).then(setJobs)
      listPackingCorrections(date).then(setExistingCorrections)
    }
  }, [open, date, form])

  const selectedAllotmentId = Form.useWatch('allotment', form) as number | undefined
  const boxesAdjustment = Form.useWatch('boxes_adjustment', form) as number | undefined
  const selectedJob = jobs.find((job) => job.id === selectedAllotmentId)
  // Total Boxes Packed already accounts for any earlier correction on this
  // same Job, so Revised Numbers stays accurate even if a Job gets
  // corrected more than once.
  const priorCorrectionsTotal = existingCorrections
    .filter((c) => c.allotment === selectedAllotmentId)
    .reduce((sum, c) => sum + c.boxes_adjustment, 0)
  const totalBoxesPacked = selectedJob ? selectedJob.boxes_packed + priorCorrectionsTotal : null
  const revisedTotal = totalBoxesPacked !== null ? totalBoxesPacked + (boxesAdjustment || 0) : null

  const handleSubmit = async (values: FormValues) => {
    setError(null)
    setSubmitting(true)
    try {
      await createPackingCorrection({
        allotment: values.allotment,
        boxes_adjustment: values.boxes_adjustment,
        reason: values.reason,
      })
      onApplied()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not apply this correction.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      title={`Add Correction${date ? ` — ${date}` : ''}`}
      open={open}
      onCancel={onClose}
      onOk={() => form.submit()}
      confirmLoading={submitting}
      okText="Apply Correction"
      destroyOnHidden
    >
      {error && <Alert type="error" title={error} showIcon style={{ marginBottom: 16 }} />}
      <Text type="secondary" style={{ display: 'block', marginBottom: 16, fontSize: 13 }}>
        This adds a signed adjustment on top of what was already recorded — it doesn't change the
        original entry. It also posts to the Export Order's own Packing tab, the same as the
        original box count.
      </Text>
      <Form<FormValues> form={form} layout="vertical" onFinish={(values) => void handleSubmit(values)}>
        <Form.Item
          label="Job"
          name="allotment"
          rules={[{ required: true, message: 'Pick which Job this correction is against.' }]}
        >
          <Select
            placeholder="Select a Job released on this date"
            options={jobs.map((job) => ({
              value: job.id,
              label: `${job.job_id} — ${job.customer_sku_code}`,
            }))}
          />
        </Form.Item>

        {selectedJob && (
          <Descriptions
            size="small"
            column={1}
            bordered
            style={{ marginBottom: 16 }}
            items={[
              { key: 'sku', label: 'Customer SKU', children: selectedJob.customer_sku_code },
              {
                key: 'total',
                label: 'Total Boxes Packed',
                children: totalBoxesPacked?.toLocaleString(),
              },
              {
                key: 'revised',
                label: 'Revised Numbers',
                children: (
                  <Text strong type={boxesAdjustment ? (boxesAdjustment < 0 ? 'danger' : 'success') : undefined}>
                    {revisedTotal?.toLocaleString()}
                  </Text>
                ),
              },
            ]}
          />
        )}

        <Form.Item
          label="Boxes Adjustment"
          name="boxes_adjustment"
          tooltip="A negative number if boxes were overcounted, positive if undercounted."
          rules={[
            { required: true, message: 'Enter an adjustment.' },
            {
              validator: async (_, value: number) => {
                if (value === 0) throw new Error('Enter a non-zero adjustment.')
              },
            },
          ]}
        >
          <InputNumber style={{ width: '100%' }} placeholder="e.g. -3 or +2" />
        </Form.Item>
        <Form.Item
          label="Reason"
          name="reason"
          rules={[{ required: true, whitespace: true, message: 'Enter a reason for this correction.' }]}
        >
          <TextArea rows={3} placeholder="Why is this being corrected?" />
        </Form.Item>
      </Form>
    </Modal>
  )
}
