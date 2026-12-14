"""Add multi-channel campaigns, channel connections and deliveries.

Revision ID: 8b5e3d0f2a41
Revises: 7a4d2c9e1f30
"""

import sqlalchemy as sa
from alembic import op

revision = "8b5e3d0f2a41"
down_revision = "7a4d2c9e1f30"
branch_labels = None
depends_on = None


def _timestamps():
    return [
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
    ]


def upgrade():
    op.create_table(
        "channel_connections",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("organization_id", sa.Integer(), nullable=False),
        sa.Column("channel", sa.String(length=30), nullable=False),
        sa.Column(
            "display_name", sa.String(length=200), server_default="", nullable=False
        ),
        sa.Column("config", sa.JSON(), nullable=False),
        sa.Column("created_by", sa.Integer(), nullable=True),
        *_timestamps(),
        sa.ForeignKeyConstraint(
            ["organization_id"], ["organizations.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(["created_by"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("organization_id", "channel", name="uq_channel_connection"),
    )
    op.create_index("ix_channel_connections_id", "channel_connections", ["id"])
    op.create_index(
        "ix_channel_connections_organization_id",
        "channel_connections",
        ["organization_id"],
    )

    op.create_table(
        "channel_campaigns",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("organization_id", sa.Integer(), nullable=False),
        sa.Column("created_by", sa.Integer(), nullable=True),
        sa.Column("workflow_id", sa.Integer(), nullable=True),
        sa.Column("name", sa.String(length=160), nullable=False),
        sa.Column(
            "objective",
            sa.String(length=40),
            server_default="lead_generation",
            nullable=False,
        ),
        sa.Column("channels", sa.JSON(), nullable=False),
        sa.Column(
            "audience", sa.String(length=30), server_default="all_leads", nullable=False
        ),
        sa.Column("audience_stage", sa.String(length=60), nullable=True),
        sa.Column("message", sa.Text(), server_default="", nullable=False),
        sa.Column(
            "email_subject", sa.String(length=200), server_default="", nullable=False
        ),
        sa.Column("image_url", sa.String(length=1000), nullable=True),
        sa.Column("start_date", sa.String(length=10), nullable=True),
        sa.Column(
            "window_start", sa.String(length=5), server_default="10:00", nullable=False
        ),
        sa.Column(
            "window_end", sa.String(length=5), server_default="19:00", nullable=False
        ),
        sa.Column(
            "timezone",
            sa.String(length=64),
            server_default="Asia/Kolkata",
            nullable=False,
        ),
        sa.Column("daily_limit", sa.Integer(), server_default="100", nullable=False),
        sa.Column(
            "status", sa.String(length=20), server_default="draft", nullable=False
        ),
        sa.Column(
            "source", sa.String(length=30), server_default="manual", nullable=False
        ),
        sa.Column("contact_file", sa.JSON(), nullable=True),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.Column("launched_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        *_timestamps(),
        sa.ForeignKeyConstraint(
            ["organization_id"], ["organizations.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(["created_by"], ["users.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["workflow_id"], ["workflows.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_channel_campaigns_id", "channel_campaigns", ["id"])
    op.create_index(
        "ix_channel_campaigns_organization_id", "channel_campaigns", ["organization_id"]
    )
    op.create_index(
        "ix_channel_campaigns_org_status",
        "channel_campaigns",
        ["organization_id", "status"],
    )

    op.create_table(
        "channel_deliveries",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("organization_id", sa.Integer(), nullable=False),
        sa.Column("campaign_id", sa.Integer(), nullable=False),
        sa.Column("contact_id", sa.Integer(), nullable=True),
        sa.Column("channel", sa.String(length=30), nullable=False),
        sa.Column("recipient", sa.String(length=320), nullable=True),
        sa.Column(
            "status", sa.String(length=20), server_default="pending", nullable=False
        ),
        sa.Column("provider_message_id", sa.String(length=200), nullable=True),
        sa.Column("error", sa.Text(), nullable=True),
        sa.Column("sent_at", sa.DateTime(timezone=True), nullable=True),
        *_timestamps(),
        sa.ForeignKeyConstraint(
            ["organization_id"], ["organizations.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["campaign_id"], ["channel_campaigns.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["contact_id"], ["crm_contacts.id"], ondelete="SET NULL"
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "campaign_id", "channel", "contact_id", name="uq_channel_delivery_contact"
        ),
    )
    op.create_index("ix_channel_deliveries_id", "channel_deliveries", ["id"])
    op.create_index(
        "ix_channel_deliveries_organization_id",
        "channel_deliveries",
        ["organization_id"],
    )
    op.create_index(
        "ix_channel_deliveries_campaign_status",
        "channel_deliveries",
        ["campaign_id", "status"],
    )


def downgrade():
    op.drop_table("channel_deliveries")
    op.drop_table("channel_campaigns")
    op.drop_table("channel_connections")
