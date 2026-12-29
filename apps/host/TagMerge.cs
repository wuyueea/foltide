using Microsoft.Data.Sqlite;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Serialization;

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
record TagMergeCommand(Guid Op, string Kind, string[] TargetIds, int[] TargetVersions, string KeepId, string? Preview);
record MergeTag(string Id, string Name, int Version, int Count);
record TagMergeResult(string Kind, string Preview, string KeepId, MergeTag[] Tags,
    int RelationCount, int ResourceCount, int DuplicateCount, Guid? Op = null, int? Changed = null);
record TagMergeReceipt(TagMergeCommand Command, TagMergeResult Result, DeleteChange[] Removed, int PreviewVersion = 1);

sealed partial class Library
{
    static bool ValidMerge(TagMergeCommand command, bool preview) =>
        command.Kind == "merge-tags" &&
        command.TargetIds is { Length: >= 2 } ids && !ids.Any(string.IsNullOrEmpty) &&
        ids.Distinct(StringComparer.Ordinal).Count() == ids.Length && ids.Contains(command.KeepId) &&
        command.TargetVersions is { } versions && versions.Length == ids.Length && versions.All(v => v > 0) &&
        (preview ? command.Op == Guid.Empty && command.Preview == null
                 : command.Op != Guid.Empty && !string.IsNullOrEmpty(command.Preview));

    static byte[] TagMergeFingerprint(TagMergeCommand command) =>
        [5, .. SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(command))];

    static void VerifyTagMergeReceipt(Guid op, byte[] hash, string json)
    {
        var receipt = JsonSerializer.Deserialize<TagMergeReceipt>(json);
        if (receipt?.Command is not { } command || receipt.PreviewVersion is not (1 or 2) ||
            command.Op != op || !ValidMerge(command, false) ||
            !hash.SequenceEqual(TagMergeFingerprint(command))) throw new InvalidDataException();
    }

    sealed record TagMergePlan(TagMergeReceipt Receipt, Membership[] Added);

    // A tag's name version survives recycling. An empty tag has no edge
    // versions either, so also bind its most recent return to the active set.
    // Read only the command from deletion history, not the full relationship lists.
    sealed record DeletionReference(DeleteCommand Command);
    static void TrackTagRestore(Dictionary<string, Guid> restores, DeleteCommand command)
    {
        if (command.ObjectType == "tag" && command.Kind is "restore" or "undo-delete")
            foreach (var id in command.TargetIds!) restores[id] = command.Op;
    }

    static Dictionary<string, Guid> ReadTagRestores(SqliteCommand query)
    {
        var restores = new Dictionary<string, Guid>();
        query.CommandText = "SELECT result FROM receipts WHERE length(fingerprint)=33 AND substr(fingerprint,1,1)=x'03' ORDER BY rowid";
        using var rows = query.ExecuteReader();
        while (rows.Read())
            TrackTagRestore(restores, JsonSerializer.Deserialize<DeletionReference>(rows.GetString(0))!.Command);
        return restores;
    }

    // The same calculation runs during preview, inside the write transaction and
    // against historical state at the exact point of the receipt during verification.
    static TagMergePlan? PlanTagMerge(TagMergeCommand command, Organization state, Dictionary<string,int> versions,
        Dictionary<string, Guid>? restores)
    {
        var ids = command.TargetIds;
        var keep = command.KeepId;
        var selected = ids.ToHashSet(StringComparer.Ordinal);
        // Row order is not part of the merge. Keep the digest and replay stable
        // even when the database and historical dictionaries enumerate differently.
        var links = state.ResourceTags.Values.Where(x => x.Active && selected.Contains(x.TagId!))
            .OrderBy(x => x.ResourceId, StringComparer.Ordinal).ThenBy(x => x.TagId, StringComparer.Ordinal).ToArray();
        var groups = links.ToLookup(x => x.TagId!);
        var tags = new MergeTag[ids.Length];
        var removed = new List<DeleteChange>();
        for (var i = 0; i < ids.Length; i++)
        {
            var id = ids[i];
            if (!state.Tags.TryGetValue(id, out var tag) || tag.Version != command.TargetVersions[i]) return null;
            tags[i] = new(id, tag.Name, tag.Version, groups[id].Count());
            if (id == keep) continue;
            foreach (var link in groups[id])
                removed.Add(new("tag", link.ResourceId, null, id, false, link.Version + 1));
        }

        var resources = links.Select(link => link.ResourceId).Distinct().ToArray();
        var added = new List<Membership>();
        foreach (var resource in resources)
        {
            if (!versions.ContainsKey(resource)) return null;
            var prior = state.ResourceTags.GetValueOrDefault((resource, keep));
            if (prior?.Active != true)
                added.Add(new(resource, null, true, (prior?.Version ?? 0) + 1, TagId: keep));
        }
        // Include unchanged keeper links and reactivated edge versions, even
        // when an intervening edit leaves all visible counts identical.
        // A null map is reserved for replay of stored v1 receipts. Omitting
        // the field reproduces the original digest without accepting v1 writes.
        var payload = JsonSerializer.SerializeToUtf8Bytes(new {
            command.Kind, keep, tags, links, added, resourceVersions = resources.Select(id => versions[id]),
            restoreOps = restores == null ? null : ids.Select(id => restores.GetValueOrDefault(id)).ToArray()
        }, OrganizationJson);
        var preview = Convert.ToHexString(SHA256.HashData(payload));
        var result = new TagMergeResult(command.Kind, preview, keep, tags, links.Length,
            resources.Length, links.Length - resources.Length);
        if (command.Op != Guid.Empty) result = result with { Op = command.Op, Changed = ids.Length - 1 };
        return new(new(command, result, [.. removed], restores == null ? 1 : 2), [.. added]);
    }

    // Project only the recycled sources for the existing bin and per-tag restore.
    // A restore does not reverse the surviving tag's newly gained relationships.
    static DeleteReceipt MergeDeletion(TagMergeReceipt receipt)
    {
        var result = receipt.Result;
        var objects = result.Tags.Where(tag => tag.Id != result.KeepId)
            .Select(tag => new DeleteObject("tag", tag.Id, "deleted", tag.Version)).ToArray();
        var op = receipt.Command.Op;
        var command = new DeleteCommand(op, "delete", "tag", objects.Select(x => x.Id).ToArray(),
            objects.Select(x => x.Version).ToArray(), result.Preview);
        return new(op, "delete", command, objects, receipt.Removed, objects.Length + receipt.Removed.Length);
    }

    static void ReplayTagMerge(TagMergeReceipt receipt, Organization state, Dictionary<string,int> versions,
        Dictionary<(string Type,string Id),(int Version,Guid Op)> deleted, Dictionary<Guid,DeleteReceipt> originals,
        Dictionary<string, Guid> restores)
    {
        var command = receipt.Command;
        if (command.TargetIds.Any(id => deleted.ContainsKey(("tag", id))) ||
            PlanTagMerge(command, state, versions, receipt.PreviewVersion == 1 ? null : restores) is not { } plan ||
            command.Preview != plan.Receipt.Result.Preview ||
            receipt.Result?.Tags == null || !receipt.Result.Tags.SequenceEqual(plan.Receipt.Result.Tags) ||
            (receipt.Result with { Tags = plan.Receipt.Result.Tags }) != plan.Receipt.Result ||
            receipt.Removed == null || !receipt.Removed.SequenceEqual(plan.Receipt.Removed))
            throw new InvalidDataException();

        foreach (var addition in plan.Added) state.ResourceTags[(addition.ResourceId, command.KeepId)] = addition;
        foreach (var change in receipt.Removed) ApplyHistoricalChange(state, change);
        var deletion = MergeDeletion(receipt);
        foreach (var item in deletion.Objects) deleted.Add(("tag", item.Id), (item.Version, command.Op));
        originals.Add(command.Op, deletion);
    }

    static TagMergePlan? ReadTagMerge(SqliteCommand query, TagMergeCommand command) =>
        PlanTagMerge(command, ReadOrganization(query), ResourceVersions(query, false), ReadTagRestores(query));

    public IResult PreviewTagMerge(TagMergeCommand command)
    {
        if (!ValidMerge(command, true)) return InvalidOrganization();
        lock (gate)
        {
            using var query = db.CreateCommand();
            var plan = ReadTagMerge(query, command);
            return plan == null ? Stale() : Results.Ok(plan.Receipt.Result);
        }
    }

    public IResult MergeTags(TagMergeCommand command, bool checkOnly = false)
    {
        if (command.Op == Guid.Empty) return InvalidOrganization();
        lock (gate)
        {
            using var tx = db.BeginTransaction(deferred: true);
            using var query = db.CreateCommand();
            query.Transaction = tx;
            var fingerprint = TagMergeFingerprint(command);
            query.Parameters.AddWithValue("$op", command.Op.ToString());
            query.CommandText = "SELECT fingerprint,result FROM receipts WHERE op=$op";
            using (var prior = query.ExecuteReader())
            {
                if (prior.Read())
                {
                    if (!fingerprint.SequenceEqual((byte[])prior[0])) return Results.Conflict(new { state = "mismatch" });
                    return Results.Ok(JsonSerializer.Deserialize<TagMergeReceipt>(prior.GetString(1))!.Result);
                }
            }
            if (!ValidMerge(command, false)) return InvalidOrganization();
            if (checkOnly) return Results.NotFound();
            var plan = ReadTagMerge(query, command);
            if (plan == null || plan.Receipt.Result.Preview != command.Preview) return Stale();
            var deletion = MergeDeletion(plan.Receipt);
            WriteMemberships(query, plan.Added);
            ApplyDelete(query, command.Op, deletion.Objects, deletion.Changes);
            InsertReceipt(query, command.Op, fingerprint, plan.Receipt);
            Commit(tx);
            return Results.Ok(plan.Receipt.Result);
        }
    }
}
