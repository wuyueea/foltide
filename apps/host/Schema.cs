sealed partial class Library
{
    // Explicit creation order survives a VACUUM. Inactive links retain their
    // last version so removing and re-adding cannot revive a stale undo.
    static readonly string[] OrganizationTables = [
        """
        CREATE TABLE deleted_objects (
            object_type TEXT NOT NULL CHECK(object_type IN ('resource','collection','tag')),
            id TEXT NOT NULL CHECK(length(id)>0), version INTEGER NOT NULL CHECK(version>0),
            deleted_at TEXT NOT NULL CHECK(length(deleted_at)>0),
            operation TEXT NOT NULL CHECK(length(operation)=36),
            PRIMARY KEY(object_type,id)
        ) STRICT
        """,
        """
        CREATE TABLE collections (
            seq INTEGER PRIMARY KEY CHECK(seq>0), id TEXT NOT NULL UNIQUE,
            name TEXT NOT NULL, name_key TEXT NOT NULL UNIQUE,
            icon TEXT NOT NULL, color TEXT NOT NULL, version INTEGER NOT NULL CHECK(version>0)
        ) STRICT
        """,
        """
        CREATE TABLE memberships (
            resource_id TEXT NOT NULL REFERENCES resources(id),
            collection_id TEXT NOT NULL REFERENCES collections(id),
            active INTEGER NOT NULL CHECK(active IN (0,1)), version INTEGER NOT NULL CHECK(version>0),
            PRIMARY KEY(resource_id,collection_id)
        ) STRICT
        """,
        """
        CREATE TABLE tags (
            id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL,
            name_key TEXT NOT NULL UNIQUE, version INTEGER NOT NULL CHECK(version>0)
        ) STRICT
        """,
        """
        CREATE TABLE resource_tags (
            resource_id TEXT NOT NULL REFERENCES resources(id),
            tag_id TEXT NOT NULL REFERENCES tags(id),
            active INTEGER NOT NULL CHECK(active IN (0,1)), version INTEGER NOT NULL CHECK(version>0),
            PRIMARY KEY(resource_id,tag_id)
        ) STRICT
        """,
        """
        CREATE TABLE inbox (
            resource_id TEXT PRIMARY KEY NOT NULL REFERENCES resources(id),
            active INTEGER NOT NULL CHECK(active IN (0,1)), version INTEGER NOT NULL CHECK(version>0)
        ) STRICT
        """,
        """
        CREATE TABLE pins (
            resource_id TEXT PRIMARY KEY NOT NULL REFERENCES resources(id),
            position INTEGER UNIQUE CHECK(position>0), version INTEGER NOT NULL CHECK(version>0)
        ) STRICT
        """
    ];
    // The relationship tables are keyed by resource first because resource
    // reads are the common path. Deletion and restore also enumerate by the
    // collection or tag, so keep those lookups indexed without changing the
    // stable composite primary keys or their version semantics.
    static readonly string[] OrganizationIndexes = [
        "CREATE INDEX ix_memberships_collection_active ON memberships(collection_id,active)",
        "CREATE INDEX ix_resource_tags_tag_active ON resource_tags(tag_id,active)"
    ];
    static readonly string OrganizationTablesAndIndexes =
        string.Join(";",OrganizationTables.Concat(OrganizationIndexes));
    static readonly string OrganizationTablesWithoutMarker =
        string.Join(";",OrganizationTables.Skip(1).Concat(OrganizationIndexes));
    static readonly string RebuildDeletedObjects =
        "ALTER TABLE deleted_objects RENAME TO deleted_objects_legacy;" +
        OrganizationTables[0] + ";" +
        "INSERT INTO deleted_objects(object_type,id,version,deleted_at,operation) " +
        "SELECT object_type,id,version,deleted_at,operation FROM deleted_objects_legacy;" +
        "DROP TABLE deleted_objects_legacy;";
    static readonly string UpgradeToV3 = OrganizationTablesAndIndexes + ";PRAGMA user_version=3;";
}
