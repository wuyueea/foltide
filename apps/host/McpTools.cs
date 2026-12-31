using System.Text.Json;

sealed partial class Library
{
    sealed class McpError(string code,int? index=null) : Exception(code)
    {
        public int? Index { get; } = index;
    }

    // Build the advertised schemas and the strict argument checks from the same field lists.
    sealed record McpField(object Schema,Func<JsonElement,bool> Accepts);
    sealed record McpTool(string Description,McpField Input,bool RequiresOrganize=false,bool Writes=false);

    static class McpTools
    {
        static readonly McpField Text = new(new {type="string"},v=>v.ValueKind==JsonValueKind.String);
        static readonly McpField Id = new(new {type="string",minLength=1},
            v=>Text.Accepts(v) && !string.IsNullOrWhiteSpace(v.GetString()));
        static readonly McpField Flag = new(new {type="boolean"},v=>v.ValueKind is JsonValueKind.True or JsonValueKind.False);
        static readonly McpField Ids = ArrayOf(Id,1);
        static readonly McpField Name = new(new {type="string",minLength=1,description="Up to 40 Unicode characters after trimming."},Id.Accepts);
        static readonly McpField Ref = new(new {type="string",minLength=1,
            description="Unique local name, not a UUID. Use it directly as an ID in later steps."},Id.Accepts);

        static McpField Choice(params string[] values) =>
            new(new {type="string",@enum=values},v=>Text.Accepts(v) && values.Contains(v.GetString()));

        static McpField Number(int minimum,int maximum,int fallback) =>
            new(new {type="integer",minimum,maximum,@default=fallback},
                v=>v.ValueKind==JsonValueKind.Number && v.TryGetInt32(out var n) && n>=minimum && n<=maximum);

        static McpField ArrayOf(McpField item,int minItems=0,int? maxItems=null) =>
            new(maxItems==null ? new {type="array",items=item.Schema,minItems}
                : (object)new {type="array",items=item.Schema,minItems,maxItems},
                v=>v.ValueKind==JsonValueKind.Array && v.GetArrayLength()>=minItems &&
                    (maxItems==null || v.GetArrayLength()<=maxItems) && v.EnumerateArray().All(item.Accepts));

        static McpField Shape(string[] required,Dictionary<string,McpField> fields,int minProperties=0,int? maxProperties=null)
        {
            var schema = new Dictionary<string,object> {
                ["type"]="object",["properties"]=fields.ToDictionary(p=>p.Key,p=>p.Value.Schema),
                ["required"]=required,["additionalProperties"]=false
            };
            if (minProperties>0) schema["minProperties"]=minProperties;
            if (maxProperties!=null) schema["maxProperties"]=maxProperties;
            return new(schema,v=>v.ValueKind==JsonValueKind.Object && v.GetPropertyCount()>=minProperties &&
                (maxProperties==null || v.GetPropertyCount()<=maxProperties) &&
                required.All(k=>v.TryGetProperty(k,out _)) && v.EnumerateObject().All(p=>
                    fields.TryGetValue(p.Name,out var field) && field.Accepts(p.Value)));
        }

        static Dictionary<string,McpField> Operations()
        {
            var icon = Choice([..Icons]);
            var color = Choice(CollectionColors);
            var steps = new Dictionary<string,McpField>();
            void Step(string kind,string[] required,Dictionary<string,McpField> fields,int minProperties=0)
            {
                fields["kind"]=Choice(kind);
                steps.Add(kind,Shape(["kind",..required],fields,minProperties));
            }
            Step("create_collection",["name"],new() {["ref"]=Ref,["name"]=Name,["icon"]=icon,["color"]=color});
            Step("update_collection",["collectionId"],new() {
                ["collectionId"]=Id,["name"]=Name,["icon"]=icon,["color"]=color
            },3);
            Step("create_tag",["name"],new() {["ref"]=Ref,["name"]=Name});
            Step("rename_tag",["tagId","name"],new() {["tagId"]=Id,["name"]=Name});
            Step("capture_resource",["url"],new() {
                ["ref"]=Ref,["url"]=Id,["title"]=Text,["note"]=Text,["sourceName"]=Text,["sourceUrl"]=Text,
                ["inbox"]=Flag,["collectionIds"]=ArrayOf(Id),["tagIds"]=ArrayOf(Id)
            });
            Step("edit_resource",["resourceId"],new() {
                ["resourceId"]=Id,["title"]=Text,["note"]=Text,["sourceName"]=Text,["sourceUrl"]=Text
            },3);
            foreach (var kind in new[]{"add_to_collection","remove_from_collection"})
                Step(kind,["collectionId","resourceIds"],new() {["collectionId"]=Id,["resourceIds"]=Ids});
            Step("add_tags",["resourceIds","tagIds"],new() {["resourceIds"]=Ids,["tagIds"]=Ids});
            Step("remove_tag",["resourceIds","tagId"],new() {["resourceIds"]=Ids,["tagId"]=Id});
            foreach (var kind in new[]{"set_inbox","set_pinned"})
                Step(kind,["resourceIds","active"],new() {["resourceIds"]=Ids,["active"]=Flag});
            return steps;
        }

        static readonly Dictionary<string,McpField> Steps = Operations();
        static readonly McpField Operation = new(new {oneOf=Steps.Values.Select(s=>s.Schema).ToArray()},
            v=>v.ValueKind==JsonValueKind.Object && v.TryGetProperty("kind",out var kind) &&
                Text.Accepts(kind) && Steps.TryGetValue(kind.GetString()!,out var shape) && shape.Accepts(v));

        public static readonly Dictionary<string,McpTool> Tools = new() {
            ["library_overview"]=new("Active collections and tags, counts, and allowed collection icons and colors.",Shape([],new())),
            ["search_resources"]=new("Search active resources. All words and all requested tags must match. Details are omitted by default.",
                Shape([],new() {
                    ["query"]=Text,["scope"]=Choice("all","inbox","pinned","recent","uncollected"),
                    ["collectionId"]=Id,["tagIds"]=ArrayOf(Id),["limit"]=Number(1,100,30),
                    ["offset"]=Number(0,int.MaxValue,0),["includeDetails"]=Flag
                })),
            ["get_resource"]=new("Get active resource details by ID or exact URL. Supply only one.",
                Shape([],new() {["id"]=Id,["url"]=Id},1,1)),
            ["plan_organization"]=new("Preview up to 100 operations on at most 200 resources. References use earlier ref names directly. Show the user the complete preview and request confirmation.",
                Shape(["operations"],new() {["operations"]=ArrayOf(Operation,1,100)}),true),
            ["apply_organization"]=new("Apply the exact unexpired plan once, only after explicit user confirmation.",
                Shape(["planId","confirm"],new() {
                    ["planId"]=Id,["confirm"]=new(new {type="boolean",@const=true},v=>v.ValueKind==JsonValueKind.True)
                }),true,true)
        };

        public static object List(bool organize) => new {
            tools=Tools.Where(p=>organize || !p.Value.RequiresOrganize).Select(p=>new {
                name=p.Key,description=p.Value.Description,inputSchema=p.Value.Input.Schema,
                annotations=new {readOnlyHint=!p.Value.Writes,destructiveHint=false,openWorldHint=false}
            }).ToArray()
        };

        public static void Validate(string name,McpTool tool,JsonElement args)
        {
            if (tool.Input.Accepts(args)) return;
            if (name=="plan_organization" && args.ValueKind==JsonValueKind.Object &&
                args.TryGetProperty("operations",out var steps) && steps.ValueKind==JsonValueKind.Array && steps.GetArrayLength()<=100)
            {
                var index = 0;
                foreach (var step in steps.EnumerateArray())
                {
                    if (!Operation.Accepts(step)) throw new McpError("invalid-operation",index);
                    index++;
                }
            }
            throw new McpError("invalid-arguments");
        }
    }
}
