"""Add organization-scoped first-party CRM contacts.

Revision ID: 1c9f6e2a73b4
Revises: d6a83e2b19f0
"""

import sqlalchemy as sa
from alembic import op

revision = "1c9f6e2a73b4"
down_revision = "d6a83e2b19f0"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "crm_contacts",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("organization_id", sa.Integer(), nullable=False),
        sa.Column("owner_user_id", sa.Integer(), nullable=True),
        sa.Column("name", sa.String(length=160), nullable=False),
        sa.Column("phone", sa.String(length=40), nullable=True),
        sa.Column("email", sa.String(length=320), nullable=True),
        sa.Column("company", sa.String(length=160), nullable=True),
        sa.Column("stage", sa.String(length=60), server_default="New", nullable=False),
        sa.Column(
            "source", sa.String(length=80), server_default="manual", nullable=False
        ),
        sa.Column("notes", sa.Text(), server_default="", nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(
            ["organization_id"], ["organizations.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(["owner_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_crm_contacts_id", "crm_contacts", ["id"])
    op.create_index(
        "ix_crm_contacts_organization_id", "crm_contacts", ["organization_id"]
    )
    op.create_index(
        "ix_crm_contacts_org_created", "crm_contacts", ["organization_id", "created_at"]
    )
    op.create_index(
        "ix_crm_contacts_org_stage", "crm_contacts", ["organization_id", "stage"]
    )


def downgrade():
    op.drop_index("ix_crm_contacts_org_stage", table_name="crm_contacts")
    op.drop_index("ix_crm_contacts_org_created", table_name="crm_contacts")
    op.drop_index("ix_crm_contacts_organization_id", table_name="crm_contacts")
    op.drop_index("ix_crm_contacts_id", table_name="crm_contacts")
    op.drop_table("crm_contacts")
