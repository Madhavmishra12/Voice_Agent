"""inbox for email and SMS: channel and subject on conversation messages

The whatsapp_messages table now stores every channel's conversation
messages. ``contact_phone`` holds a phone number (WhatsApp, SMS) or an email
address (email), so it grows to 320 characters.

Revision ID: d6f8b2c4e0a3
Revises: c5e7a1b3d9f2
Create Date: 2026-12-16
"""

import sqlalchemy as sa
from alembic import op

revision = "d6f8b2c4e0a3"
down_revision = "c5e7a1b3d9f2"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "whatsapp_messages",
        sa.Column("channel", sa.String(20), nullable=False, server_default="whatsapp"),
    )
    op.add_column("whatsapp_messages", sa.Column("subject", sa.String(300)))
    op.alter_column(
        "whatsapp_messages",
        "contact_phone",
        type_=sa.String(320),
        existing_type=sa.String(20),
        existing_nullable=False,
    )
    op.alter_column(
        "whatsapp_messages",
        "provider_message_id",
        type_=sa.String(300),
        existing_type=sa.String(120),
        existing_nullable=True,
    )
    op.drop_index("ix_whatsapp_messages_chat", table_name="whatsapp_messages")
    op.create_index(
        "ix_whatsapp_messages_chat",
        "whatsapp_messages",
        ["organization_id", "channel", "contact_phone", "created_at"],
    )


def downgrade() -> None:
    op.execute("DELETE FROM whatsapp_messages WHERE channel <> 'whatsapp'")
    op.drop_index("ix_whatsapp_messages_chat", table_name="whatsapp_messages")
    op.create_index(
        "ix_whatsapp_messages_chat",
        "whatsapp_messages",
        ["organization_id", "contact_phone", "created_at"],
    )
    op.alter_column(
        "whatsapp_messages",
        "provider_message_id",
        type_=sa.String(120),
        existing_type=sa.String(300),
        existing_nullable=True,
    )
    op.alter_column(
        "whatsapp_messages",
        "contact_phone",
        type_=sa.String(20),
        existing_type=sa.String(320),
        existing_nullable=False,
    )
    op.drop_column("whatsapp_messages", "subject")
    op.drop_column("whatsapp_messages", "channel")
