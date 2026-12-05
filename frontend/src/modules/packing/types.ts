export type PackingLineStatus = 'BACKLOG' | 'IN_PROGRESS' | 'ON_HOLD' | 'COMPLETED'

export interface PackingLineRow {
  export_order_line: number
  customer_id: number
  customer_name: string
  order_no: string
  customer_sku_code: string
  required_pieces: number
  required_cartons: number
  packed_cartons: number
  pending_cartons: number
  is_on_hold: boolean
  status: PackingLineStatus
  last_updated_at: string | null
}

export type PackingAllotmentStatus = 'DRAFT' | 'RELEASED'

export interface PackingAllotmentRow {
  id: number
  export_order_line: number
  customer_name: string
  order_no: string
  customer_sku_code: string
  date: string
  allotted_cartons: number
  status: PackingAllotmentStatus
  released_at: string | null
  pending_cartons: number
  packed_today_cartons: number
  job_id: string | null
  pieces_per_pouch: number | null
  pouches_per_carton: number | null
  pieces_per_carton: number | null
  total_pieces: number | null
  // Pouches/boxes recorded so far for this Job, and how many more boxes
  // its pouches actually support right now — see `services.
  // packing_summary_for_allotment`/`record_boxing_output`.
  // `available_boxes` is null when the line has no `pouches_per_carton`
  // to judge against (unenforced, not "unlimited").
  pouches_packed: number
  boxes_packed: number
  available_boxes: number | null
}

export type WorkCentreOperationalStatus = 'RUNNING' | 'DOWN'

// Which recording action this Work Centre actually supports — derived
// server-side from its configured process (see
// `services.records_kind_for_work_centre`), not a separately-set field.
// 'UNCONFIGURED' means no process is assigned yet.
export type WorkCentreRecordsKind = 'SORTING' | 'BOXING' | 'UNCONFIGURED'

export interface WorkCentreRow {
  id: number
  code: string
  name: string
  is_active: boolean
  status: WorkCentreOperationalStatus
  records_kind: WorkCentreRecordsKind
}

export interface WorkCentreRecordRow {
  id: number
  job_id: string | null
  work_centre_code: string
  work_centre_name: string
  customer_name: string
  order_no: string
  customer_sku_code: string
  packed_plates: number
  pouches_packed: number
  downgraded: number
  rejected: number
  total_plates: number
  operators: string[]
  created_at: string
}

export interface RecordWorkCentreOutputPayload {
  allotment: number
  work_centre: number
  packed_plates: number
  pouches_packed: number
  downgraded: number
  rejected: number
  employee_ids: number[]
}

export interface BoxingRecordRow {
  id: number
  job_id: string | null
  work_centre_code: string
  work_centre_name: string
  customer_name: string
  order_no: string
  customer_sku_code: string
  boxes_packed: number
  operators: string[]
  created_at: string
}

export interface RecordBoxingOutputPayload {
  allotment: number
  work_centre: number
  boxes_packed: number
  employee_ids: number[]
}

export interface DayReconciliationRow {
  id: number
  job_id: string | null
  customer_name: string
  order_no: string
  customer_sku_code: string
  allotted_cartons: number
  allotted_plates: number | null
  recorded_plates: number
  shortfall_plates: number | null
  // Plates-vs-pouches-vs-boxes reconciliation — a soft warning, never
  // blocking. The `expected_*`/`*_discrepancy` fields are null when the
  // line has no ratio (`pieces_per_pouch`/`pouches_per_carton`) to judge
  // against, not when there's no mismatch. `packed_plates` is Good-grade
  // output only (what actually gets pouched) — distinct from
  // `recorded_plates` above, which is total Good+Standard+Scrap.
  packed_plates: number
  pouches_packed: number
  expected_pouches: number | null
  pouching_discrepancy: number | null
  boxes_packed: number
  expected_boxes: number | null
  boxing_discrepancy: number | null
}

export interface DayReconciliation {
  date: string
  already_closed: boolean
  rows: DayReconciliationRow[]
}

export type PackingDayStatus = 'PENDING' | 'CLOSED'

// One row per date that's ever had Packing floor activity — the
// Transactions screen. `closeable` marks the one PENDING date (if any)
// Close can act on right now — closing always happens in order, so an
// earlier overdue date blocks every later one. See
// `services.packing_days_summary`.
export interface PackingDay {
  date: string
  status: PackingDayStatus
  closeable: boolean
  packed_plates: number
  pouches_packed: number
  boxes_packed: number
}

// A signed adjustment against one Job's Boxing output on an
// already-closed day — the only correction mechanism this module offers
// (see `services.apply_boxing_correction`). Also posts a real
// `export_orders.PackingTransaction` for the same delta, so it's visible
// on the Export Order's own Packing tab too.
export interface PackingCorrectionRow {
  id: number
  allotment: number
  date: string
  job_id: string | null
  customer_sku_code: string
  boxes_adjustment: number
  // Boxes Packed for this Job immediately before/after this correction —
  // a running total per allotment, so a second correction on the same
  // Job shows the already-corrected value as `old_value`, not the raw
  // original recording. See `services.corrections_with_running_totals`.
  old_value: number
  revised_value: number
  reason: string
  created_by_name: string
  created_at: string
}

export interface CreatePackingCorrectionPayload {
  allotment: number
  boxes_adjustment: number
  reason: string
}
