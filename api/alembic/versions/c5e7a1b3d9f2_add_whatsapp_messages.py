"""add whatsapp messages (two-way WhatsApp conversations)

Revision ID: c5e7a1b3d9f2
Revises: b4d6f0a2c8e1
Create Date: 2026-12-16
"""

import sqlalchemy as sa
from alembic import op

revision = "c5e7a1b3d9f2"
down_revision = "b4d6f0a2c8e1"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "whatsapp_messages",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "organization_id",
            sa.Integer(),
            sa.ForeignKey("organizations.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("contact_phone", sa.String(length=20), nullable=False),
        sa.Column("contact_name", sa.String(length=160), nullable=True),
        sa.Column("chat_jid", sa.String(length=120), nullable=True),
        sa.Column("direction", sa.String(length=8), nullable=False),
        sa.Column("sender", sa.String(length=16), nullable=False),
        sa.Column("body", sa.Text(), nullable=False, server_default=""),
        sa.Column("provider_message_id", sa.String(length=120), nullable=True),
        sa.Column(
            "crm_contact_id",
            sa.Integer(),
            sa.ForeignKey("crm_contacts.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_whatsapp_messages_id", "whatsapp_messages", ["id"])
    op.create_index(
        "ix_whatsapp_messages_chat",
        "whatsapp_messages",
        ["organization_id", "contact_phone", "created_at"],
    )
    op.create_index(
        "uq_whatsapp_messages_provider_id",
        "whatsapp_messages",
        ["organization_id", "provider_message_id"],
        unique=True,
        postgresql_where=sa.text("provider_message_id IS NOT NULL"),
    )


def downgrade() -> None:
    op.drop_index("uq_whatsapp_messages_provider_id", table_name="whatsapp_messages")
    op.drop_index("ix_whatsapp_messages_chat", table_name="whatsapp_messages")
    op.drop_index("ix_whatsapp_messages_id", table_name="whatsapp_messages")
    op.drop_table("whatsapp_messages")
