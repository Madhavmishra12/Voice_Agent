"""add user display name

Revision ID: a3c5e9f1d2b7
Revises: 9d1e7c4b2f60
Create Date: 2026-12-14
"""

import sqlalchemy as sa

from alembic import op

revision = "a3c5e9f1d2b7"
down_revision = "9d1e7c4b2f60"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("name", sa.String(length=120), nullable=True))


def downgrade() -> None:
    op.drop_column("users", "name")
