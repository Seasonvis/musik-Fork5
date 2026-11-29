"""Keep deleted library tracks restorable for fourteen days."""
from alembic import op
from sqlalchemy import Column, Text, inspect

from musik.db.migrations import migrate_connection

revision = "musik_16"
down_revision = "musik_15"
branch_labels = None
depends_on = None


def upgrade() -> None:
    connection = op.get_bind()
    if connection.dialect.name == "sqlite":
        migrate_connection(connection.connection.driver_connection)
        return
    columns = {column["name"] for column in inspect(connection).get_columns("tracks")}
    if "deleted_at" not in columns:
        op.add_column("tracks", Column("deleted_at", Text))
    op.create_index("idx_tracks_deleted_at", "tracks", ["deleted_at"], if_not_exists=True)


def downgrade() -> None:
    raise RuntimeError("musik data migrations are forward-only; restore a verified backup to roll back")
