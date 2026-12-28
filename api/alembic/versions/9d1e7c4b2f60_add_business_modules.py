"""Add products, quotes/invoices and agentic automations.

Revision ID: 9d1e7c4b2f60
Revises: 8b5e3d0f2a41
"""

import sqlalchemy as sa
from alembic import op

revision = "9d1e7c4b2f60"
down_revision = "8b5e3d0f2a41"
branch_labels = None
depends_on = None


def _org():
    return sa.Column(
        "organization_id",
        sa.Integer(),
        sa.ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )


def _user(name):
    return sa.Column(
        name,
        sa.Integer(),
        sa.ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )


def _timestamps():
    return [
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
    ]


def upgrade():
    op.create_table(
        "products",
        sa.Column("id", sa.Integer(), primary_key=True),
        _org(),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("sku", sa.String(80), nullable=True),
        sa.Column("description", sa.Text(), server_default="", nullable=False),
        sa.Column("unit_price", sa.Float(), server_default="0", nullable=False),
        sa.Column("currency", sa.String(3), server_default="INR", nullable=False),
        sa.Column("tax_rate", sa.Float(), server_default="0", nullable=False),
        sa.Column("unit", sa.String(30), server_default="unit", nullable=False),
        sa.Column("is_active", sa.Boolean(), server_default="true", nullable=False),
        *_timestamps(),
    )
    op.create_index("ix_products_id", "products", ["id"])
    op.create_index("ix_products_organization_id", "products", ["organization_id"])

    op.create_table(
        "sales_documents",
        sa.Column("id", sa.Integer(), primary_key=True),
        _org(),
        sa.Column("kind", sa.String(10), nullable=False),
        sa.Column("number", sa.String(40), nullable=False),
        sa.Column("status", sa.String(20), server_default="draft", nullable=False),
        sa.Column(
            "contact_id",
            sa.Integer(),
            sa.ForeignKey("crm_contacts.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("customer_name", sa.String(200), server_default="", nullable=False),
        sa.Column("customer_email", sa.String(320), nullable=True),
        sa.Column("customer_phone", sa.String(40), nullable=True),
        sa.Column("customer_address", sa.Text(), server_default="", nullable=False),
        sa.Column("currency", sa.String(3), server_default="INR", nullable=False),
        sa.Column("items", sa.JSON(), nullable=False),
        sa.Column("subtotal", sa.Float(), server_default="0", nullable=False),
        sa.Column("discount", sa.Float(), server_default="0", nullable=False),
        sa.Column("tax_total", sa.Float(), server_default="0", nullable=False),
        sa.Column("total", sa.Float(), server_default="0", nullable=False),
        sa.Column("amount_paid", sa.Float(), server_default="0", nullable=False),
        sa.Column("issue_date", sa.DateTime(timezone=True), nullable=True),
        sa.Column("due_date", sa.DateTime(timezone=True), nullable=True),
        sa.Column("notes", sa.Text(), server_default="", nullable=False),
        sa.Column("terms", sa.Text(), server_default="", nullable=False),
        sa.Column(
            "source_document_id",
            sa.Integer(),
            sa.ForeignKey("sales_documents.id", ondelete="SET NULL"),
            nullable=True,
        ),
        _user("created_by_user_id"),
        *_timestamps(),
        sa.UniqueConstraint(
            "organization_id", "kind", "number", name="uq_sales_document_number"
        ),
    )
    op.create_index("ix_sales_documents_id", "sales_documents", ["id"])
    op.create_index(
        "ix_sales_documents_organization_id", "sales_documents", ["organization_id"]
    )
    op.create_index(
        "ix_sales_documents_org_kind", "sales_documents", ["organization_id", "kind"]
    )

    op.create_table(
        "automations",
        sa.Column("id", sa.Integer(), primary_key=True),
        _org(),
        sa.Column("name", sa.String(160), nullable=False),
        sa.Column("description", sa.Text(), server_default="", nullable=False),
        sa.Column("trigger", sa.String(40), nullable=False),
        sa.Column("conditions", sa.JSON(), nullable=False),
        sa.Column("steps", sa.JSON(), nullable=False),
        sa.Column("is_active", sa.Boolean(), server_default="true", nullable=False),
        sa.Column("run_count", sa.Integer(), server_default="0", nullable=False),
        sa.Column("last_run_at", sa.DateTime(timezone=True), nullable=True),
        _user("created_by_user_id"),
        *_timestamps(),
    )
    op.create_index("ix_automations_id", "automations", ["id"])
    op.create_index(
        "ix_automations_organization_id", "automations", ["organization_id"]
    )
    op.create_index(
        "ix_automations_org_trigger", "automations", ["organization_id", "trigger"]
    )

    op.create_table(
        "automation_runs",
        sa.Column("id", sa.Integer(), primary_key=True),
        _org(),
        sa.Column(
            "automation_id",
            sa.Integer(),
            sa.ForeignKey("automations.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("event", sa.JSON(), nullable=False),
        sa.Column("status", sa.String(20), server_default="running", nullable=False),
        sa.Column("next_step", sa.Integer(), server_default="0", nullable=False),
        sa.Column("log", sa.JSON(), nullable=False),
        sa.Column("error", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_automation_runs_id", "automation_runs", ["id"])
    op.create_index(
        "ix_automation_runs_organization_id", "automation_runs", ["organization_id"]
    )
    op.create_index(
        "ix_automation_runs_automation",
        "automation_runs",
        ["automation_id", "created_at"],
    )


def downgrade():
    op.drop_table("automation_runs")
    op.drop_table("automations")
    op.drop_table("sales_documents")
    op.drop_table("products")
