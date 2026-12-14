"""Add follow-up tasks to the built-in CRM.

Revision ID: 7a4d2c9e1f30
Revises: 1c9f6e2a73b4
"""

import sqlalchemy as sa
from alembic import op

revision = "7a4d2c9e1f30"
down_revision = "1c9f6e2a73b4"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "crm_tasks",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("organization_id", sa.Integer(), nullable=False),
        sa.Column("contact_id", sa.Integer(), nullable=True),
        sa.Column("created_by_user_id", sa.Integer(), nullable=True),
        sa.Column("assignee_user_id", sa.Integer(), nullable=True),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("description", sa.Text(), server_default="", nullable=False),
        sa.Column(
            "status", sa.String(length=20), server_default="open", nullable=False
        ),
        sa.Column(
            "priority", sa.String(length=20), server_default="medium", nullable=False
        ),
        sa.Column("due_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(
            ["organization_id"], ["organizations.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["contact_id"], ["crm_contacts.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["created_by_user_id"], ["users.id"], ondelete="SET NULL"
        ),
        sa.ForeignKeyConstraint(
            ["assignee_user_id"], ["users.id"], ondelete="SET NULL"
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_crm_tasks_id", "crm_tasks", ["id"])
    op.create_index("ix_crm_tasks_organization_id", "crm_tasks", ["organization_id"])
    op.create_index(
        "ix_crm_tasks_org_status", "crm_tasks", ["organization_id", "status"]
    )
    op.create_index("ix_crm_tasks_contact", "crm_tasks", ["contact_id"])


def downgrade():
    op.drop_index("ix_crm_tasks_contact", table_name="crm_tasks")
    op.drop_index("ix_crm_tasks_org_status", table_name="crm_tasks")
    op.drop_index("ix_crm_tasks_organization_id", table_name="crm_tasks")
    op.drop_index("ix_crm_tasks_id", table_name="crm_tasks")
    op.drop_table("crm_tasks")
