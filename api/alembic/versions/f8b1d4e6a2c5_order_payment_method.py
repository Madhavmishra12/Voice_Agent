"""orders: payment method

Revision ID: f8b1d4e6a2c5
Revises: e7a9c3d5f1b4
Create Date: 2026-12-19
"""

import sqlalchemy as sa
from alembic import op

revision = "f8b1d4e6a2c5"
down_revision = "e7a9c3d5f1b4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "orders",
        sa.Column("payment_method", sa.String(20), nullable=False, server_default=""),
    )


def downgrade() -> None:
    op.drop_column("orders", "payment_method")
