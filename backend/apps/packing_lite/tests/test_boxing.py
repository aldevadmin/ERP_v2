from datetime import timedelta

import pytest
from django.utils import timezone

from apps.customers.models import Customer
from apps.export_orders.models import ExportOrder, ExportOrderLine, PackingTransaction
from apps.packing_lite.models import (
    BoxingRecord,
    PackingAllotment,
    PackingCorrection,
    PackingDayClosure,
    WorkCentreRecord,
)
from apps.packing_lite.services import (
    apply_boxing_correction,
    close_pending_day,
    corrections_with_running_totals,
    packing_days_summary,
    packing_summary_for_allotment,
    record_boxing_output,
    record_work_centre_output,
)
from apps.processes.models import (
    OutputClassification,
    ProcessCategory,
    ProcessDefinition,
    ProcessDefinitionVersion,
    ProcessExecution,
    ProcessInputDefinition,
    ProcessOutputDefinition,
)
from apps.work_centres.models import WorkCentre, WorkCentreProcessCapability, WorkCentreType

pytestmark = pytest.mark.django_db


@pytest.fixture
def customer(organization):
    return Customer.objects.create(code="CUST-1", name="Acme Exports", organization=organization)


@pytest.fixture
def line(customer):
    order = ExportOrder.objects.create(
        order_number="EO-2026-0001",
        customer=customer,
        customer_po_number="PO-1",
        customer_po_date="2026-01-01",
    )
    return ExportOrderLine.objects.create(
        export_order=order,
        line_number=1,
        customer_sku_code="SKU-A",
        original_customer_quantity=100000,
        original_customer_unit=ExportOrderLine.Unit.PIECE,
        pieces_per_pouch=1,
        pouches_per_carton=10,
    )


@pytest.fixture
def allotment(line, organization):
    return PackingAllotment.objects.create(
        export_order_line=line,
        date=timezone.localdate(),
        allotted_cartons=5,
        status=PackingAllotment.Status.RELEASED,
        released_at=timezone.now(),
        organization=organization,
    )


@pytest.fixture
def sorting_work_centre(organization):
    """A real Sorting/Packing Work Centre on the old engine — Good/
    Standard/Scrap outputs — so `record_work_centre_output` can produce a
    genuine `packed_plates` (Good) figure for the plates-vs-pouches
    reconciliation tests, instead of `_add_pouches_packed`'s bare
    stand-in (which has no outputs at all).
    """
    wc_type, _ = WorkCentreType.objects.get_or_create(
        name="Station", defaults={"organization": organization}
    )
    work_centre = WorkCentre.objects.create(
        code="CSP-1", name="Sorting Station", type=wc_type, organization=organization
    )
    category = ProcessCategory.objects.create(name="Sorting", organization=organization)
    definition = ProcessDefinition.objects.create(
        name="Sorting", code="SORTING", organization=organization
    )
    version = ProcessDefinitionVersion.objects.create(
        process_definition=definition, version_number=1, category=category, organization=organization
    )
    ProcessInputDefinition.objects.create(
        process_version=version,
        sequence=1,
        input_type=ProcessInputDefinition.InputType.WIP,
        uom="PCS",
        organization=organization,
    )
    for i, name in enumerate(("Good", "Standard", "Scrap"), start=1):
        ProcessOutputDefinition.objects.create(
            process_version=version,
            sequence=i,
            item_type=ProcessOutputDefinition.ItemType.PRODUCT,
            uom="PCS",
            classification=OutputClassification.objects.get(name=name),
            organization=organization,
        )
    WorkCentreProcessCapability.objects.create(
        work_centre=work_centre, process_definition=definition, organization=organization
    )
    return work_centre


@pytest.fixture
def boxing_work_centre(organization):
    wc_type, _ = WorkCentreType.objects.get_or_create(
        name="Station", defaults={"organization": organization}
    )
    work_centre = WorkCentre.objects.create(
        code="WC-BOX-1", name="Boxing Station", type=wc_type, organization=organization
    )
    category = ProcessCategory.objects.create(name="Boxing", organization=organization)
    definition = ProcessDefinition.objects.create(
        name="Boxing", code="BOXING", organization=organization
    )
    version = ProcessDefinitionVersion.objects.create(
        process_definition=definition, version_number=1, category=category, organization=organization
    )
    ProcessInputDefinition.objects.create(
        process_version=version,
        sequence=1,
        input_type=ProcessInputDefinition.InputType.WIP,
        uom="PCS",
        organization=organization,
    )
    ProcessOutputDefinition.objects.create(
        process_version=version,
        sequence=1,
        item_type=ProcessOutputDefinition.ItemType.PRODUCT,
        uom="PCS",
        classification=OutputClassification.objects.get(name="Good"),
        organization=organization,
    )
    WorkCentreProcessCapability.objects.create(
        work_centre=work_centre, process_definition=definition, organization=organization
    )
    return work_centre


def _add_pouches_packed(allotment: PackingAllotment, quantity: int) -> WorkCentreRecord:
    """A minimal `WorkCentreRecord` for reconciliation tests — only
    `pouches_packed` matters here, so the execution it wraps is a bare
    stand-in, not a realistic plate-packing one.
    """
    category = ProcessCategory.objects.create(
        name=f"Packing-{quantity}", organization=allotment.organization
    )
    definition = ProcessDefinition.objects.create(
        name=f"Packing-{quantity}", code=f"PACK-{quantity}", organization=allotment.organization
    )
    version = ProcessDefinitionVersion.objects.create(
        process_definition=definition,
        version_number=1,
        category=category,
        organization=allotment.organization,
    )
    execution = ProcessExecution.objects.create(
        process_version=version, date=timezone.localdate(), organization=allotment.organization
    )
    return WorkCentreRecord.objects.create(
        allotment=allotment,
        execution=execution,
        pouches_packed=quantity,
        organization=allotment.organization,
    )


class TestRecordBoxingOutput:
    def test_creates_record_wrapping_a_real_execution(self, allotment, boxing_work_centre):
        _add_pouches_packed(allotment, 100)  # pouches_per_carton=10 -> up to 10 boxes

        record = record_boxing_output(
            allotment=allotment,
            work_centre=boxing_work_centre,
            boxes_packed=8,
            employee_ids=[],
            user=None,
        )

        assert isinstance(record, BoxingRecord)
        assert record.execution.total_output_quantity == 8
        assert record.execution.work_centre == boxing_work_centre
        assert record.execution.export_order_line == allotment.export_order_line

    def test_rejects_zero_quantity(self, allotment, boxing_work_centre):
        with pytest.raises(ValueError, match="greater than zero"):
            record_boxing_output(
                allotment=allotment,
                work_centre=boxing_work_centre,
                boxes_packed=0,
                employee_ids=[],
                user=None,
            )

    def test_blocked_once_the_date_is_closed(self, allotment, boxing_work_centre):
        PackingDayClosure.objects.create(date=allotment.date, organization=allotment.organization)

        with pytest.raises(ValueError, match="already closed"):
            record_boxing_output(
                allotment=allotment,
                work_centre=boxing_work_centre,
                boxes_packed=8,
                employee_ids=[],
                user=None,
            )

    def test_requires_a_configured_process(self, allotment, organization):
        wc_type, _ = WorkCentreType.objects.get_or_create(
            name="Station", defaults={"organization": organization}
        )
        unconfigured = WorkCentre.objects.create(
            code="WC-BOX-2", name="Unconfigured", type=wc_type, organization=organization
        )

        with pytest.raises(ValueError, match="no process configured"):
            record_boxing_output(
                allotment=allotment,
                work_centre=unconfigured,
                boxes_packed=8,
                employee_ids=[],
                user=None,
            )

    def test_rejects_more_boxes_than_pouches_allow(self, allotment, boxing_work_centre):
        _add_pouches_packed(allotment, 70)  # pouches_per_carton=10 -> only 7 boxes possible

        with pytest.raises(ValueError, match="Only 7 more box"):
            record_boxing_output(
                allotment=allotment,
                work_centre=boxing_work_centre,
                boxes_packed=8,
                employee_ids=[],
                user=None,
            )

    def test_accounts_for_boxes_already_recorded(self, allotment, boxing_work_centre):
        _add_pouches_packed(allotment, 100)  # -> 10 boxes total available
        record_boxing_output(
            allotment=allotment, work_centre=boxing_work_centre, boxes_packed=6,
            employee_ids=[], user=None,
        )

        with pytest.raises(ValueError, match="Only 4 more box"):
            record_boxing_output(
                allotment=allotment, work_centre=boxing_work_centre, boxes_packed=5,
                employee_ids=[], user=None,
            )

    def test_allowed_when_the_line_has_no_pouches_per_carton(self, allotment, boxing_work_centre):
        allotment.export_order_line.pouches_per_carton = None
        allotment.export_order_line.save(update_fields=["pouches_per_carton"])

        record = record_boxing_output(
            allotment=allotment, work_centre=boxing_work_centre, boxes_packed=8,
            employee_ids=[], user=None,
        )

        assert record is not None


class TestPackingSummaryForAllotment:
    def test_flags_a_shortfall_against_pouches_per_carton(self, allotment, boxing_work_centre):
        _add_pouches_packed(allotment, 100)  # pouches_per_carton=10 -> expects 10 cartons
        record_boxing_output(
            allotment=allotment, work_centre=boxing_work_centre, boxes_packed=8,
            employee_ids=[], user=None,
        )

        summary = packing_summary_for_allotment(allotment)

        assert summary == {
            "packed_plates": 0,  # `_add_pouches_packed`'s execution has no real outputs
            "pouches_packed": 100,
            "expected_pouches": 0,
            "pouching_discrepancy": 100,
            "boxes_packed": 8,
            "expected_boxes": 10,
            "boxing_discrepancy": -2,
        }

    def test_none_when_the_line_has_no_pouches_per_carton(self, allotment, boxing_work_centre):
        allotment.export_order_line.pouches_per_carton = None
        allotment.export_order_line.save(update_fields=["pouches_per_carton"])
        _add_pouches_packed(allotment, 100)

        summary = packing_summary_for_allotment(allotment)

        assert summary["expected_boxes"] is None
        assert summary["boxing_discrepancy"] is None

    def test_flags_a_shortfall_against_pieces_per_pouch(self, allotment, sorting_work_centre):
        # line fixture sets pieces_per_pouch=1, so 250 Good plates -> expects 250 pouches.
        record_work_centre_output(
            allotment=allotment, work_centre=sorting_work_centre, packed_plates=250,
            pouches_packed=240, downgraded=0, rejected=0, employee_ids=[], user=None,
        )

        summary = packing_summary_for_allotment(allotment)

        assert summary["packed_plates"] == 250
        assert summary["expected_pouches"] == 250
        assert summary["pouching_discrepancy"] == -10

    def test_none_when_the_line_has_no_pieces_per_pouch(self, allotment, sorting_work_centre):
        allotment.export_order_line.pieces_per_pouch = None
        allotment.export_order_line.save(update_fields=["pieces_per_pouch"])
        record_work_centre_output(
            allotment=allotment, work_centre=sorting_work_centre, packed_plates=250,
            pouches_packed=240, downgraded=0, rejected=0, employee_ids=[], user=None,
        )

        summary = packing_summary_for_allotment(allotment)

        assert summary["expected_pouches"] is None
        assert summary["pouching_discrepancy"] is None


class TestClosePendingDaySnapshotsBoxingReconciliation:
    def test_snapshot_captures_the_discrepancy(self, allotment, boxing_work_centre):
        _add_pouches_packed(allotment, 100)
        record_boxing_output(
            allotment=allotment, work_centre=boxing_work_centre, boxes_packed=8,
            employee_ids=[], user=None,
        )

        closure = close_pending_day(user=None)

        assert closure.date == allotment.date
        assert len(closure.boxing_reconciliation) == 1
        row = closure.boxing_reconciliation[0]
        assert row["allotment_id"] == allotment.id
        assert row["order_no"] == allotment.export_order_line.export_order.order_number
        assert row["customer_sku_code"] == "SKU-A"
        assert row["pouches_packed"] == 100
        assert row["boxes_packed"] == 8
        assert row["expected_boxes"] == 10
        assert row["boxing_discrepancy"] == -2

    def test_does_not_block_closing_when_nothing_was_boxed(self, allotment):
        _add_pouches_packed(allotment, 100)

        closure = close_pending_day(user=None)

        row = closure.boxing_reconciliation[0]
        assert row["boxes_packed"] == 0
        assert row["boxing_discrepancy"] == -10


class TestClosePendingDayPostsPackingTransactions:
    def test_posts_a_carton_completed_transaction_for_boxes_packed(
        self, allotment, boxing_work_centre
    ):
        _add_pouches_packed(allotment, 100)
        record_boxing_output(
            allotment=allotment, work_centre=boxing_work_centre, boxes_packed=8,
            employee_ids=[], user=None,
        )

        close_pending_day(user=None)

        transactions = list(allotment.export_order_line.packing_transactions.all())
        assert len(transactions) == 1
        txn = transactions[0]
        assert txn.entry_type == PackingTransaction.EntryType.CARTON_COMPLETED
        assert txn.cartons_packed == 8
        assert txn.date == allotment.date
        assert allotment.export_order_line.packed_cartons == 8

    def test_posts_nothing_when_no_boxes_were_recorded(self, allotment):
        _add_pouches_packed(allotment, 100)

        close_pending_day(user=None)

        assert allotment.export_order_line.packing_transactions.count() == 0
        assert allotment.export_order_line.packed_cartons == 0

    def test_never_posts_from_plate_or_pouch_output_alone(self, allotment):
        """Plate/pouch output never becomes a completed carton on its
        own — only a real Boxing record does (see the service docstring).
        """
        _add_pouches_packed(allotment, 500)

        close_pending_day(user=None)

        assert allotment.export_order_line.packing_transactions.count() == 0

    def test_same_line_multiple_allotments_post_one_summary_transaction(
        self, line, organization, boxing_work_centre
    ):
        """Two separate releases of the same SKU on the same day (see
        `PackingAllotment`'s own docstring on why that's allowed) must
        collapse into a single daily summary transaction, not one row
        per release.
        """
        first = PackingAllotment.objects.create(
            export_order_line=line,
            date=timezone.localdate(),
            allotted_cartons=5,
            status=PackingAllotment.Status.RELEASED,
            released_at=timezone.now(),
            organization=organization,
        )
        second = PackingAllotment.objects.create(
            export_order_line=line,
            date=timezone.localdate(),
            allotted_cartons=5,
            status=PackingAllotment.Status.RELEASED,
            released_at=timezone.now(),
            organization=organization,
        )
        _add_pouches_packed(first, 30)
        _add_pouches_packed(second, 40)
        record_boxing_output(
            allotment=first, work_centre=boxing_work_centre, boxes_packed=3,
            employee_ids=[], user=None,
        )
        record_boxing_output(
            allotment=second, work_centre=boxing_work_centre, boxes_packed=4,
            employee_ids=[], user=None,
        )

        close_pending_day(user=None)

        transactions = list(line.packing_transactions.all())
        assert len(transactions) == 1
        assert transactions[0].cartons_packed == 7
        assert line.packed_cartons == 7

    def test_different_lines_post_separate_transactions(
        self, customer, organization, boxing_work_centre
    ):
        order = ExportOrder.objects.create(
            order_number="EO-2026-0002", customer=customer, customer_po_number="PO-2",
            customer_po_date="2026-01-01",
        )
        other_line = ExportOrderLine.objects.create(
            export_order=order, line_number=1, customer_sku_code="SKU-B",
            original_customer_quantity=100000, original_customer_unit=ExportOrderLine.Unit.PIECE,
            pieces_per_pouch=1, pouches_per_carton=10,
        )
        first = PackingAllotment.objects.create(
            export_order_line=other_line, date=timezone.localdate(), allotted_cartons=5,
            status=PackingAllotment.Status.RELEASED, released_at=timezone.now(),
            organization=organization,
        )
        _add_pouches_packed(first, 30)
        record_boxing_output(
            allotment=first, work_centre=boxing_work_centre, boxes_packed=3,
            employee_ids=[], user=None,
        )

        close_pending_day(user=None)

        assert other_line.packing_transactions.count() == 1
        assert other_line.packing_transactions.first().cartons_packed == 3


class TestPackingDaysSummary:
    def test_a_pending_day_with_released_work_is_closeable(self, allotment, boxing_work_centre):
        _add_pouches_packed(allotment, 100)
        record_boxing_output(
            allotment=allotment, work_centre=boxing_work_centre, boxes_packed=8,
            employee_ids=[], user=None,
        )

        rows = packing_days_summary()

        assert len(rows) == 1
        row = rows[0]
        assert row["date"] == allotment.date
        assert row["status"] == "PENDING"
        assert row["closeable"] is True
        assert row["pouches_packed"] == 100
        assert row["boxes_packed"] == 8

    def test_closing_flips_status_and_closeable(self, allotment, boxing_work_centre):
        _add_pouches_packed(allotment, 100)
        record_boxing_output(
            allotment=allotment, work_centre=boxing_work_centre, boxes_packed=8,
            employee_ids=[], user=None,
        )

        close_pending_day(user=None)
        row = packing_days_summary()[0]

        assert row["status"] == "CLOSED"
        assert row["closeable"] is False

    def test_only_the_earliest_pending_day_is_closeable(self, line, organization):
        yesterday = timezone.localdate() - timedelta(days=1)
        overdue = PackingAllotment.objects.create(
            export_order_line=line, date=yesterday, allotted_cartons=5,
            status=PackingAllotment.Status.RELEASED, released_at=timezone.now(),
            organization=organization,
        )
        today = PackingAllotment.objects.create(
            export_order_line=line, date=timezone.localdate(), allotted_cartons=5,
            status=PackingAllotment.Status.RELEASED, released_at=timezone.now(),
            organization=organization,
        )
        _add_pouches_packed(overdue, 50)
        _add_pouches_packed(today, 51)

        rows = {row["date"]: row for row in packing_days_summary()}

        assert rows[yesterday]["closeable"] is True
        assert rows[timezone.localdate()]["closeable"] is False

    def test_a_day_with_no_released_work_is_not_listed(self):
        assert packing_days_summary() == []


class TestApplyBoxingCorrection:
    def test_rejects_correction_against_a_day_that_is_not_closed_yet(
        self, allotment, boxing_work_centre
    ):
        _add_pouches_packed(allotment, 100)
        record_boxing_output(
            allotment=allotment, work_centre=boxing_work_centre, boxes_packed=8,
            employee_ids=[], user=None,
        )

        with pytest.raises(ValueError, match="isn't closed yet"):
            apply_boxing_correction(
                allotment, boxes_adjustment=-2, reason="Miscounted", user=None,
            )

    def test_rejects_zero_adjustment(self, allotment, boxing_work_centre):
        _add_pouches_packed(allotment, 100)
        record_boxing_output(
            allotment=allotment, work_centre=boxing_work_centre, boxes_packed=8,
            employee_ids=[], user=None,
        )
        close_pending_day(user=None)

        with pytest.raises(ValueError, match="non-zero"):
            apply_boxing_correction(allotment, boxes_adjustment=0, reason="Oops", user=None)

    def test_rejects_a_blank_reason(self, allotment, boxing_work_centre):
        _add_pouches_packed(allotment, 100)
        record_boxing_output(
            allotment=allotment, work_centre=boxing_work_centre, boxes_packed=8,
            employee_ids=[], user=None,
        )
        close_pending_day(user=None)

        with pytest.raises(ValueError, match="reason is required"):
            apply_boxing_correction(allotment, boxes_adjustment=-2, reason="   ", user=None)

    def test_negative_correction_nets_into_packed_cartons(self, allotment, boxing_work_centre):
        _add_pouches_packed(allotment, 100)
        record_boxing_output(
            allotment=allotment, work_centre=boxing_work_centre, boxes_packed=8,
            employee_ids=[], user=None,
        )
        close_pending_day(user=None)
        line = allotment.export_order_line
        assert line.packed_cartons == 8

        correction = apply_boxing_correction(
            allotment, boxes_adjustment=-3, reason="Overcounted by 3", user=None,
        )

        assert isinstance(correction, PackingCorrection)
        assert correction.boxes_adjustment == -3
        assert correction.packing_transaction.cartons_packed == -3
        assert correction.packing_transaction.export_order_line == line
        assert "Overcounted by 3" in correction.packing_transaction.remarks
        assert line.packed_cartons == 5

    def test_positive_correction_nets_into_packed_cartons(self, allotment, boxing_work_centre):
        _add_pouches_packed(allotment, 100)
        record_boxing_output(
            allotment=allotment, work_centre=boxing_work_centre, boxes_packed=8,
            employee_ids=[], user=None,
        )
        close_pending_day(user=None)
        line = allotment.export_order_line

        apply_boxing_correction(
            allotment, boxes_adjustment=2, reason="Undercounted by 2", user=None,
        )

        assert line.packed_cartons == 10


class TestCorrectionsWithRunningTotals:
    def test_a_single_correction_shows_the_original_as_old_value(
        self, allotment, boxing_work_centre
    ):
        _add_pouches_packed(allotment, 100)
        record_boxing_output(
            allotment=allotment, work_centre=boxing_work_centre, boxes_packed=8,
            employee_ids=[], user=None,
        )
        close_pending_day(user=None)
        correction = apply_boxing_correction(
            allotment, boxes_adjustment=-3, reason="Overcounted", user=None,
        )

        [row] = corrections_with_running_totals(PackingCorrection.objects.all())

        assert row["correction"] == correction
        assert row["old_value"] == 8
        assert row["revised_value"] == 5

    def test_a_second_correction_builds_on_the_first(self, allotment, boxing_work_centre):
        _add_pouches_packed(allotment, 100)
        record_boxing_output(
            allotment=allotment, work_centre=boxing_work_centre, boxes_packed=8,
            employee_ids=[], user=None,
        )
        close_pending_day(user=None)
        first = apply_boxing_correction(
            allotment, boxes_adjustment=-3, reason="Overcounted", user=None,
        )
        second = apply_boxing_correction(
            allotment, boxes_adjustment=2, reason="Actually undercounted a bit", user=None,
        )

        rows = corrections_with_running_totals(PackingCorrection.objects.all())
        by_id = {row["correction"].id: row for row in rows}

        assert by_id[first.id]["old_value"] == 8
        assert by_id[first.id]["revised_value"] == 5
        assert by_id[second.id]["old_value"] == 5
        assert by_id[second.id]["revised_value"] == 7
