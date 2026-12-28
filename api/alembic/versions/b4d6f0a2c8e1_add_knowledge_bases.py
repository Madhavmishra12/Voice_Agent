"""add knowledge bases (collections of documents, web pages and FAQs)

Revision ID: b4d6f0a2c8e1
Revises: a3c5e9f1d2b7
Create Date: 2026-12-15
"""

import sqlalchemy as sa
from alembic import op

revision = "b4d6f0a2c8e1"
down_revision = "a3c5e9f1d2b7"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "knowledge_bases",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("uuid", sa.String(length=36), nullable=False, unique=True),
        sa.Column(
            "organization_id",
            sa.Integer(),
            sa.ForeignKey("organizations.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("name", sa.String(length=160), nullable=False),
        sa.Column("description", sa.Text(), nullable=False, server_default=""),
        sa.Column("faqs", sa.JSON(), nullable=False, server_default="[]"),
        sa.Column(
            "faq_document_id",
            sa.Integer(),
            sa.ForeignKey("knowledge_base_documents.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("created_by", sa.Integer(), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default="true"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_knowledge_bases_id", "knowledge_bases", ["id"])
    op.create_index("ix_knowledge_bases_org", "knowledge_bases", ["organization_id"])
    op.add_column(
        "knowledge_base_documents",
        sa.Column("knowledge_base_id", sa.Integer(), nullable=True),
    )
    op.create_foreign_key(
        "fk_kb_documents_knowledge_base",
        "knowledge_base_documents",
        "knowledge_bases",
        ["knowledge_base_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_index(
        "ix_knowledge_base_documents_knowledge_base_id",
        "knowledge_base_documents",
        ["knowledge_base_id"],
    )
    # Existing documents move into one "General documents" base per workspace.
    op.execute(
        """
        INSERT INTO knowledge_bases (uuid, organization_id, name, description, faqs,
                                     is_active, created_at, updated_at)
        SELECT gen_random_uuid()::text, organization_id, 'General documents',
               'Documents uploaded before knowledge bases existed.', '[]',
               true, now(), now()
        FROM knowledge_base_documents
        WHERE is_active
        GROUP BY organization_id
        """
    )
    op.execute(
        """
        UPDATE knowledge_base_documents d
        SET knowledge_base_id = kb.id
        FROM knowledge_bases kb
        WHERE kb.organization_id = d.organization_id
          AND kb.name = 'General documents'
          AND d.knowledge_base_id IS NULL
        """
    )


def downgrade() -> None:
    op.drop_index(
        "ix_knowledge_base_documents_knowledge_base_id",
        table_name="knowledge_base_documents",
    )
    op.drop_constraint(
        "fk_kb_documents_knowledge_base", "knowledge_base_documents", type_="foreignkey"
    )
    op.drop_column("knowledge_base_documents", "knowledge_base_id")
    op.drop_index("ix_knowledge_bases_org", table_name="knowledge_bases")
    op.drop_index("ix_knowledge_bases_id", table_name="knowledge_bases")
    op.drop_table("knowledge_bases")
