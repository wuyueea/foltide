using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;

sealed partial class Library
{
    sealed record McpSummary(int CreatedCollections=0,int UpdatedCollections=0,int CreatedTags=0,
        int RenamedTags=0,int CapturedResources=0,int EditedResources=0,int MembershipChanges=0,int Skipped=0);

    // The pending plan holds only the effective, ordered writes, never a database handle
    // or the entire simulated library. No arguments are accepted again at apply time.
    sealed record McpPlan(string PlanId,Guid ClientId,DateTime ExpiresAt,string Generation,long BaseRevision,
        McpSummary Summary,List<McpWrite> Writes,Dictionary<string,string> CreatedIds);
    readonly List<McpPlan> mcpPlans = [];

    object PlanMcp(McpClient client,JsonElement operations)
    {
        using var query = db.CreateCommand();
        var simulation = new McpSimulation(query);
        var previewItems = new List<object>();
        foreach (var operation in operations.EnumerateArray())
        {
            var index = previewItems.Count;
            try { previewItems.Add(simulation.Step(operation,index)); }
            catch (McpError e) { throw new McpError(e.Message,index); }
        }
        var now = DateTime.UtcNow;
        var plan = new McpPlan(Guid.NewGuid().ToString(),client.ClientId,now.AddMinutes(10),generation,revision,
            simulation.Summary,simulation.Writes,simulation.CreatedIds);
        mcpPlans.RemoveAll(p=>p.ExpiresAt<=now);
        if (mcpPlans.Count>=32) mcpPlans.RemoveAt(0);
        mcpPlans.Add(plan);
        return new {plan.PlanId,plan.ExpiresAt,requiresUserConfirmation=true,
            willCreateSnapshot=plan.Writes.Count>0,plan.Summary,previewItems};
    }

    object ApplyMcp(McpClient client,string planId)
    {
        var index = mcpPlans.FindIndex(p=>p.PlanId==planId && p.ClientId==client.ClientId);
        if (index<0) throw new McpError("unknown-plan");
        var plan = mcpPlans[index];
        mcpPlans.RemoveAt(index);
        if (plan.ExpiresAt<=DateTime.UtcNow || plan.Generation!=generation || plan.BaseRevision!=revision)
            throw new McpError("stale-plan");

        // Fail closed on an unreadable audit file before changing the library.
        ReadMcpFile<McpAudit>(McpAuditPath);
        string? snapshotId = null;
        var changed = plan.Writes.Count!=0;
        if (changed)
        {
            snapshotId = Protect("pre-mcp").Id;
            using var tx = db.BeginTransaction();
            using var query = db.CreateCommand();
            query.Transaction = tx;
            foreach (var write in plan.Writes) write.Apply(query);
            query.Parameters.Clear();
            Verify(query,3);
            Commit(tx,changed:true);
        }
        try { AuditMcp(client,"apply_organization","applied",plan.Summary,snapshotId); }
        catch (Exception e) when (changed && McpStorageError(e))
        {
            // A sidecar failure after COMMIT cannot undo the transaction or invite a retry.
            return new {applied=true,changed,snapshotId,plan.Summary,plan.CreatedIds,auditRecorded=false};
        }
        if (!changed) return new {applied=true,changed,snapshotId,plan.Summary};
        return new {applied=true,changed,snapshotId,plan.Summary,plan.CreatedIds};
    }

    abstract record McpWrite
    {
        public abstract void Apply(SqliteCommand query);
    }

    sealed record McpCapture(string Id,string Url,string Key,string Title) : McpWrite
    {
        public override void Apply(SqliteCommand query)
        {
            var item = InsertResource(query,Url,Key,Title,Id);
            var op = Guid.NewGuid();
            InsertReceipt(query,op,SHA256.HashData(Encoding.UTF8.GetBytes(Url)),new Receipt(op,item,1));
        }
    }

    sealed record McpEdit(EditCommand Edit) : McpWrite
    {
        public override void Apply(SqliteCommand query)
        {
            query.Parameters.Clear();
            var assignments = new List<string>();
            foreach (var (field,value) in Edit.Values)
            {
                var column = Fields[field];
                assignments.Add($"{column}=${column},{column}_v={column}_v+1");
                query.Parameters.AddWithValue("$"+column,value);
            }
            query.Parameters.AddWithValue("$id",Edit.Id);
            query.CommandText = $"UPDATE resources SET {string.Join(",",assignments)},version=version+1 WHERE id=$id";
            if (query.ExecuteNonQuery()!=1) throw new InvalidDataException();
            var receipt = new EditReceipt(Edit.Op,Edit,Find(query,"id=$id")!,Edit.Values.Count);
            InsertReceipt(query,Edit.Op,EditFingerprint(Edit),receipt);
        }
    }

    sealed record McpGrouping(OrganizationReceipt Receipt) : McpWrite
    {
        public override void Apply(SqliteCommand query)
        {
            if (Receipt.Collection!=null) WriteCollection(query,Receipt.Collection);
            else if (Receipt.Tag!=null) WriteTag(query,Receipt.Tag);
            else WriteMemberships(query,Receipt.Changes);
            InsertReceipt(query,Receipt.Op,OrganizationFingerprint(Receipt.Command),Receipt,OrganizationJson);
        }
    }
}
