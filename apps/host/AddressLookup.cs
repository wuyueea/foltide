using Microsoft.Data.Sqlite;

sealed partial class Library
{
    static Resource? FindAddress(SqliteCommand query,string key,out bool ambiguous)
    {
        ambiguous = false;
        var path = ResourceAddress.PathStart(key);
        if (!key.AsSpan(path).Contains('%') && System.Text.Ascii.IsValid(key.AsSpan(path)))
        {
            query.Parameters.AddWithValue("$exactAddress",key);
            return Find(query,"address_key=$exactAddress");
        }
        // Use the existing binary index to restrict legacy comparisons to one origin.
        query.CommandText = Projection + " WHERE address_key >= $first AND address_key < $after";
        query.Parameters.AddWithValue("$first",key[..(path+1)]);
        query.Parameters.AddWithValue("$after",key[..path]+"0");
        var wanted = ResourceAddress.ComparisonKey(key);
        Resource? match = null;
        using var rows = query.ExecuteReader();
        while (rows.Read())
        {
            if (ResourceAddress.ComparisonKey((string)rows["address_key"]) != wanted) continue;
            if (match != null) { ambiguous = true; return null; }
            match = Read(rows);
        }
        return match;
    }
}
