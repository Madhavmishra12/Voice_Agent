"""orders: customer orders taken by AI agents or added by hand

Revision ID: e7a9c3d5f1b4
Revises: d6f8b2c4e0a3
Create Date: 2026-12-19
"""

import sqlalchemy as sa
from alembic import op

revision = "e7a9c3d5f1b4"
down_revision = "d6f8b2c4e0a3"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "orders",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "organization_id",
            sa.Integer(),
            sa.ForeignKey("organizations.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("number", sa.String(40), nullable=False),
        sa.Column("status", sa.String(20), nullable=False, server_default="new"),
        sa.Column("source", sa.String(20), nullable=False, server_default="manual"),
        sa.Column(
            "contact_id",
            sa.Integer(),
            sa.ForeignKey("crm_contacts.id", ondelete="SET NULL"),
        ),
        sa.Column(
            "workflow_run_id",
            sa.Integer(),
            sa.ForeignKey("workflow_runs.id", ondelete="SET NULL"),
        ),
        sa.Column(
            "workflow_id",
            sa.Integer(),
            sa.ForeignKey("workflows.id", ondelete="SET NULL"),
        ),
        sa.Column("customer_name", sa.String(200), nullable=False, server_default=""),
        sa.Column("customer_phone", sa.String(40)),
        sa.Column("items", sa.JSON(), nullable=False),
        sa.Column("needed_at", sa.DateTime(timezone=True)),
        sa.Column("needed_text", sa.String(200), nullable=False, server_default=""),
        sa.Column("fulfilment", sa.String(20), nullable=False, server_default="pickup"),
        sa.Column("address", sa.Text(), nullable=False, server_default=""),
        sa.Column("total", sa.Float()),
        sa.Column("currency", sa.String(3), nullable=False, server_default="INR"),
        sa.Column("notes", sa.Text(), nullable=False, server_default=""),
        sa.Column("needs_review", sa.Boolean(), nullable=False, server_default="false"),
        sa.Column("review_reason", sa.String(300), nullable=False, server_default=""),
        sa.Column("created_at", sa.DateTime(timezone=True)),
        sa.Column("updated_at", sa.DateTime(timezone=True)),
        sa.UniqueConstraint("organization_id", "number", name="uq_order_number"),
        sa.UniqueConstraint("workflow_run_id", name="uq_order_workflow_run"),
    )
    op.create_index("ix_orders_id", "orders", ["id"])
    op.create_index("ix_orders_organization_id", "orders", ["organization_id"])
    op.create_index(
        "ix_orders_org_created", "orders", ["organization_id", "created_at"]
    )
    op.create_index("ix_orders_org_needed", "orders", ["organization_id", "needed_at"])
    op.create_index("ix_orders_contact", "orders", ["contact_id"])


def downgrade() -> None:
    op.drop_table("orders")
