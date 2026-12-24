// Nexus native .NET bridge.
//
// Compiled against the .NET 8 runtime reference assemblies with the legacy
// Framework64 csc.exe (no SDK required). Rust loads the resulting assembly via
// hostfxr and calls these exported static methods as plain C functions:
//   int Run(IntPtr utf16Json, int charCount)  -> byte count of UTF-8 JSON result (negative on error JSON)
//   int Take(IntPtr dest, int capacity)      -> copies result bytes into dest, returns copied count
//   int Reset()                              -> releases the retained result buffer
//
// All operations use the in-process CoreCLR and the bundled Microsoft.AnalysisServices
// assemblies, so no PowerShell interpreter is involved. The Server connection is
// kept alive across calls for speed.

using System;
using System.Collections.Generic;
using System.Linq;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.AnalysisServices.AdomdClient;
using Microsoft.AnalysisServices.Tabular;
using Microsoft.AnalysisServices.Tabular.Serialization;

namespace NexusNative
{
    public static class Bridge
    {
        private static readonly object Sync = new object();
        private static Server _tom;
        private static AdomdConnection _adomd;
        
        private static int _adomdPort;
        private static byte[] _pending;

        public static int Run(IntPtr arg, int len)
        {
            string request = len > 0 ? Marshal.PtrToStringUni(arg, len) : string.Empty;
            try
            {
                return Respond(Handle(request));
            }
            catch (Exception ex)
            {
                return Respond(Error(ex, request));
            }
        }

        public static int Take(IntPtr dest, int capacity)
        {
            if (_pending == null || dest == IntPtr.Zero || capacity <= 0) return 0;
            int n = Math.Min(capacity, _pending.Length);
            Marshal.Copy(_pending, 0, dest, n);
            return n;
        }

        public static int Reset(IntPtr arg, int len)
        {
            _pending = null;
            return 0;
        }

        private static string Handle(string request)
        {
            string op = FirstField(request, "op");
            int port = IntField(request, "port");
            switch (op)
            {
                case "ping":
                    return Json(new Dictionary<string, object> {
                        {"success", true}, {"runtime", "hostfxr-coreclr"},
                        {"tom", typeof(Server).Assembly.GetName().Version.ToString()},
                        {"adomd", typeof(AdomdConnection).Assembly.GetName().Version.ToString()}
                    });
                case "tom.connect":
                    DisconnectTom();
                    _tom = new Server();
                    _tom.Connect("Provider=MSOLAP;Data Source=localhost:" + port + ";Timeout=60000");
                            return Json(new Dictionary<string, object> {
                        {"success", true}, {"transport", "dotnet-native"}, {"port", port},
                        {"databases", _tom.Databases.Count}, {"session", _tom.SessionID}
                    });
                case "tom.disconnect":
                    DisconnectTom();
                    return Json(new Dictionary<string, object> { {"success", true} });
                case "tom.apply":
                    return TomApply(request);
                case "tom.tmsl":
                    return TomTmsl(request);
                case "tom.tmdl.structured":
                    return TomTmdlStructured(request);
                case "tom.tmdl":
                    return TomTmdl(request);
                case "adomd.query":
                    return AdomdQuery(request, port);
                case "adomd.disconnect":
                    if (_adomd != null) { try { _adomd.Close(); } catch { } try { _adomd.Dispose(); } catch { } }
                    _adomd = null; _adomdPort = 0;
                    return Json(new Dictionary<string, object> { {"success", true} });
                default:
                    return Json(new Dictionary<string, object> { {"success", false}, {"msg", "未知的 op: " + op} });
            }
        }

        private static string TomApply(string request)
        {
            if (_tom == null || !_tom.Connected) throw new InvalidOperationException("TOM 未连接");
            string catalog = StringField(request, "catalog");
            string table = StringField(request, "table");
            string name = StringField(request, "name");
            Database db = string.IsNullOrEmpty(catalog) ? _tom.Databases[0] : _tom.Databases[catalog];
            if (db == null) throw new InvalidOperationException("数据库不存在: " + catalog);
            string action = StringField(request, "action");
            if (action == "setcalculatedtable")
            {
                Table target = db.Model.Tables.Find(table);
                Partition part = null;
                if (target != null)
                {
                    foreach (Partition p in target.Partitions) { part = p; break; }
                }
                else
                {
                    target = new Table { Name = table };
                    part = new Partition { Name = "Partition" };
                    target.Partitions.Add(part);
                    db.Model.Tables.Add(target);
                }
                if (part == null)
                {
                    part = new Partition { Name = "Partition" };
                    target.Partitions.Add(part);
                }
                part.Source = new CalculatedPartitionSource {
                    Expression = StringField(request, "expression") ?? ""
                };
                db.Model.SaveChanges();
                try
                {
                    db.Refresh();
                    Column dateColumn = target.Columns.Find("Date");
                    if (dateColumn != null)
                    {
                        dateColumn.FormatString = "yyyy-MM-dd";
                        dateColumn.DataType = DataType.DateTime;
                        db.Model.SaveChanges();
                    }
                }
                catch { }
                return Json(new Dictionary<string, object> {
                    {"success", true}, {"transport", "dotnet-native"}, {"action", action},
                    {"catalog", db.Name}, {"table", table}
                });
            }
            if (action == "createcalculatedtable")
            {
                if (db.Model.Tables.Find(table) != null)
                    throw new InvalidOperationException("表已存在: " + table);
                Table t = new Table { Name = table };
                Partition p = new Partition { Name = "Partition" };
                CalculatedPartitionSource src = new CalculatedPartitionSource {
                    Expression = StringField(request, "expression") ?? ""
                };
                p.Source = src;
                t.Partitions.Add(p);
                db.Model.Tables.Add(t);
                db.Model.SaveChanges();
                return Json(new Dictionary<string, object> {
                    {"success", true}, {"transport", "dotnet-native"}, {"action", action},
                    {"catalog", db.Name}, {"table", table}
                });
            }
            if (action == "addlastrefresh")
            {
                const string ColumnName = "最后处理时间";
                const string SummaryName = "最后更新时间表";
                const string DateFormat = "yyyy-MM-dd HH:mm:ss";
                var rows = new List<string>();
                int processedTables = 0;
                foreach (Table t in db.Model.Tables)
                {
                    Partition firstPart = null;
                    foreach (Partition p in t.Partitions) { firstPart = p; break; }
                    bool isCalculated = firstPart != null &&
                        firstPart.SourceType.ToString().Equals("Calculated", StringComparison.OrdinalIgnoreCase);
                    if (isCalculated) continue;
                    Column targetCol = null;
                    foreach (Column c in t.Columns) { if (c.Name == ColumnName) { targetCol = c; break; } }
                    if (targetCol == null)
                    {
                        CalculatedColumn col = new CalculatedColumn {
                            Name = ColumnName,
                            Expression = "NOW()",
                            DisplayFolder = "_Debug"
                        };
                        t.Columns.Add(col);
                        targetCol = col;
                    }
                    if (targetCol.DataType != DataType.DateTime) targetCol.DataType = DataType.DateTime;
                    targetCol.IsHidden = true;
                    targetCol.FormatString = DateFormat;
                    if (t.Name == SummaryName) continue;
                    rows.Add("ROW(\"表名\", \"" + t.Name.Replace("\\", "\\\\").Replace("\"", "\"\"") +
                        "\", \"最后处理时间\", FORMAT(MAX('" + t.Name.Replace("'", "''") + "'[" +
                        ColumnName.Replace("]", "]]") + "]), \"" + DateFormat + "\"))");
                    processedTables++;
                }
                if (rows.Count > 0)
                {
                    Table summary = null;
                    foreach (Table candidate in db.Model.Tables) { if (candidate.Name == SummaryName) { summary = candidate; break; } }
                    Partition summaryPart = null;
                    if (summary != null)
                    {
                        foreach (Partition p in summary.Partitions) { summaryPart = p; break; }
                    }
                    else
                    {
                        summary = new Table { Name = SummaryName };
                        summaryPart = new Partition { Name = "Partition" };
                        summary.Partitions.Add(summaryPart);
                        db.Model.Tables.Add(summary);
                    }
                    if (summaryPart == null)
                    {
                        summaryPart = new Partition { Name = "Partition" };
                        summary.Partitions.Add(summaryPart);
                    }
                    summaryPart.Source = new CalculatedPartitionSource {
                        Expression = "UNION(\n" + string.Join(",\n", rows) + "\n)"
                    };
                    summary.Description = "Nexus Auto Generated";
                }
                db.Model.SaveChanges();
                return Json(new Dictionary<string, object> {
                    {"success", true}, {"transport", "dotnet-native"}, {"action", action},
                    {"processedTables", processedTables}, {"catalog", db.Name}
                });
            }
            if (action == "create")
            {
                Table t = db.Model.Tables.Find(table);
                if (t == null) throw new InvalidOperationException("表不存在: " + table);
                Microsoft.AnalysisServices.Tabular.Measure existing = t.Measures.Find(name);
                // forceUpdate 字段只在 true 时由 Rust 侧写入载荷，用 HasField 判定
                // （载荷里是布尔 true，IntField/StringField 都读不到）。
                bool upsert = HasField(request, "forceUpdate");
                if (existing != null && !upsert) throw new InvalidOperationException("度量值已存在: " + name);
                Microsoft.AnalysisServices.Tabular.Measure created = existing;
                if (created == null)
                {
                    created = new Microsoft.AnalysisServices.Tabular.Measure { Name = name };
                    t.Measures.Add(created);
                }
                SetIfPresent(request, "expression", v => created.Expression = v);
                SetIfPresent(request, "description", v => created.Description = v);
                SetIfPresent(request, "displayFolder", v => created.DisplayFolder = v);
                SetIfPresent(request, "formatString", v => created.FormatString = v);
                db.Model.SaveChanges();
                return Json(new Dictionary<string, object> {
                    {"success", true}, {"transport", "dotnet-native"}, {"action", action},
                    {"catalog", db.Name}, {"table", table}, {"name", name},
                    {"updated", existing != null}
                });
            }
            if (action == "alter")
            {
                Table t = db.Model.Tables.Find(table);
                if (t == null) throw new InvalidOperationException("表不存在: " + table);
                string oldName = StringField(request, "oldName");
                if (string.IsNullOrEmpty(oldName)) oldName = name;
                string alterKind = (StringField(request, "kind") ?? "measure").ToLowerInvariant();
                if (alterKind == "column")
                {
                    // 概览页编辑列：改名 + 描述；表达式仅对计算列生效（与 Python 版一致）。
                    Column targetColumn = t.Columns.Find(oldName);
                    if (targetColumn == null) throw new InvalidOperationException("列不存在: " + oldName);
                    if (targetColumn.Name != name)
                    {
                        if (t.Columns.Find(name) != null) throw new InvalidOperationException("列名已存在: " + name);
                        targetColumn.Name = name;
                    }
                    SetIfPresent(request, "expression", v => {
                        CalculatedColumn calc = targetColumn as CalculatedColumn;
                        if (calc == null) throw new InvalidOperationException("普通列不支持修改表达式");
                        calc.Expression = v;
                    });
                    SetIfPresent(request, "description", v => targetColumn.Description = v);
                    // displayFolder / formatString 对列同样有意义：仅显式提供时更新。
                    SetIfPresent(request, "displayFolder", v => targetColumn.DisplayFolder = v);
                    db.Model.SaveChanges();
                    return Json(new Dictionary<string, object> {
                        {"success", true}, {"transport", "dotnet-native"}, {"action", action}, {"kind", alterKind},
                        {"catalog", db.Name}, {"table", table}, {"name", name}
                    });
                }
                if (alterKind == "folder")
                {
                    // 概览页文件夹改名：name = 旧路径（与度量值改名同约定）、newName =
                    // 新路径；把本表内 DisplayFolder 前缀等于旧路径的度量值/列整组搬到
                    // 新路径（对齐 Python update_model_item 的 folder 分支）。
                    string oldPath = (name ?? "").Replace('/', '\\').Trim();
                    string newPath = (StringField(request, "newName") ?? "").Replace('/', '\\').Trim();
                    if (oldPath.Length == 0 || newPath.Length == 0)
                        throw new InvalidOperationException("文件夹路径不能为空");
                    if (oldPath == newPath)
                        return Json(new Dictionary<string, object> {
                            {"success", true}, {"transport", "dotnet-native"}, {"action", action}, {"kind", alterKind},
                            {"catalog", db.Name}, {"table", table}, {"moved", 0},
                            {"message", "文件夹名称未发生变化"}
                        });
                    int moved = 0;
                    foreach (Microsoft.AnalysisServices.Tabular.Measure m in t.Measures)
                    {
                        string f = (m.DisplayFolder ?? "").Replace('/', '\\').Trim();
                        string nf = RewriteFolderPath(f, oldPath, newPath);
                        if (nf != m.DisplayFolder) { m.DisplayFolder = nf; moved++; }
                    }
                    foreach (Column c in t.Columns)
                    {
                        string f = (c.DisplayFolder ?? "").Replace('/', '\\').Trim();
                        string nf = RewriteFolderPath(f, oldPath, newPath);
                        if (nf != c.DisplayFolder) { c.DisplayFolder = nf; moved++; }
                    }
                    if (moved > 0) db.Model.SaveChanges();
                    return Json(new Dictionary<string, object> {
                        {"success", true}, {"transport", "dotnet-native"}, {"action", action}, {"kind", alterKind},
                        {"catalog", db.Name}, {"table", table}, {"moved", moved},
                        {"message", "已把 " + moved + " 个对象的文件夹重命名为 " + newPath}
                    });
                }
                Microsoft.AnalysisServices.Tabular.Measure target = t.Measures.Find(oldName);
                if (target == null) throw new InvalidOperationException("度量值不存在: " + oldName);
                if (target.Name != name)
                {
                    if (t.Measures.Find(name) != null) throw new InvalidOperationException("度量值已存在: " + name);
                    target.Name = name;
                }
                SetIfPresent(request, "expression", v => target.Expression = v);
                SetIfPresent(request, "description", v => target.Description = v);
                SetIfPresent(request, "displayFolder", v => target.DisplayFolder = v);
                SetIfPresent(request, "formatString", v => target.FormatString = v);
                db.Model.SaveChanges();
                return Json(new Dictionary<string, object> {
                    {"success", true}, {"transport", "dotnet-native"}, {"action", action},
                    {"catalog", db.Name}, {"table", table}, {"name", name}
                });
            }
            if (action == "movefolder")
            {
                Table t = db.Model.Tables.Find(table);
                if (t == null) throw new InvalidOperationException("表不存在: " + table);
                string folder = (StringField(request, "folder") ?? "").Replace('/', '\\').Trim();
                int moved = 0;
                foreach (string measureName in ArrayField(request, "names"))
                {
                    Microsoft.AnalysisServices.Tabular.Measure m = t.Measures.Find(measureName);
                    if (m == null) throw new InvalidOperationException("度量值不存在: " + measureName);
                    if (m.DisplayFolder != folder) { m.DisplayFolder = folder; moved++; }
                }
                if (moved > 0) db.Model.SaveChanges();
                return Json(new Dictionary<string, object> {
                    {"success", true}, {"transport", "dotnet-native"}, {"action", action},
                    {"moved", moved}, {"folder", folder}
                });
            }

            if (action == "tableexists")
            {
                Table target = null;
                foreach (Table candidate in db.Model.Tables) { if (candidate.Name == table) { target = candidate; break; } }
                return Json(new Dictionary<string, object> {
                    {"success", true}, {"exists", target != null}, {"transport", "dotnet-native"}
                });
            }

            if (action == "upsertmeasureglobal")
            {
                Table targetTableUpsert = null;
                foreach (Table candidate in db.Model.Tables) { if (candidate.Name == table) { targetTableUpsert = candidate; break; } }
                if (targetTableUpsert == null) throw new InvalidOperationException("表不存在: " + table);
                Microsoft.AnalysisServices.Tabular.Measure targetMeasure = targetTableUpsert.Measures.Find(name);
                if (targetMeasure == null)
                {
                    foreach (Table candidate in db.Model.Tables)
                    {
                        var found = candidate.Measures.Find(name);
                        if (found == null) continue;
                        candidate.Measures.Remove(found);
                        break;
                    }
                    targetMeasure = new Microsoft.AnalysisServices.Tabular.Measure { Name = name };
                    targetTableUpsert.Measures.Add(targetMeasure);
                }
                SetIfPresent(request, "expression", v => targetMeasure.Expression = v);
                SetIfPresent(request, "description", v => targetMeasure.Description = v);
                SetIfPresent(request, "displayFolder", v => targetMeasure.DisplayFolder = v);
                SetIfPresent(request, "formatString", v => targetMeasure.FormatString = v);
                db.Model.SaveChanges();
                return Json(new Dictionary<string, object> {
                    {"success", true}, {"transport", "dotnet-native"}, {"action", action},
                    {"catalog", db.Name}, {"table", table}, {"name", name}
                });
            }

            if (action == "findmeasureglobal")
            {
                bool exists = false;
                foreach (Table candidate in db.Model.Tables)
                {
                    foreach (var candidateMeasure in candidate.Measures)
                    {
                        if (candidateMeasure.Name == name) { exists = true; break; }
                    }
                    if (exists) break;
                }
                return Json(new Dictionary<string, object> {
                    {"success", true}, {"exists", exists}, {"transport", "dotnet-native"}
                });
            }

            if (action == "findmeasure")
            {
                Table findTable = db.Model.Tables.Find(table);
                if (findTable == null) return Json(new Dictionary<string, object> {
                    {"success", true}, {"exists", false}, {"transport", "dotnet-native"}
                });
                bool exists = findTable.Measures.Find(name) != null;
                return Json(new Dictionary<string, object> {
                    {"success", true}, {"exists", exists}, {"transport", "dotnet-native"}
                });
            }

            if (action == "deletemany")
            {
                Table manyTable = db.Model.Tables.Find(table);
                if (manyTable == null) throw new InvalidOperationException("表不存在: " + table);
                int deletedMany = 0;
                foreach (string measureName in ArrayField(request, "names"))
                {
                    Microsoft.AnalysisServices.Tabular.Measure m = manyTable.Measures.Find(measureName);
                    if (m == null) continue;
                    manyTable.Measures.Remove(m);
                    deletedMany++;
                }
                if (deletedMany > 0) db.Model.SaveChanges();
                return Json(new Dictionary<string, object> {
                    {"success", true}, {"transport", "dotnet-native"}, {"action", action},
                    {"deleted", deletedMany}, {"catalog", db.Name}, {"table", table}
                });
            }

            Table tbl = db.Model.Tables.Find(table);
            if (tbl == null) throw new InvalidOperationException("表不存在: " + table);
            Microsoft.AnalysisServices.Tabular.Measure measure = tbl.Measures.Find(name);
            if (action == "create")
            {
                if (measure != null) throw new InvalidOperationException("度量值已存在: " + name);
                measure = new Microsoft.AnalysisServices.Tabular.Measure { Name = name };
                tbl.Measures.Add(measure);
            }
            else if (measure == null) throw new InvalidOperationException("度量值不存在: " + name);
            if (action == "delete")
            {
                tbl.Measures.Remove(measure);
                int deleted = 1;
                db.Model.SaveChanges();
                return Json(new Dictionary<string, object> {
                    {"success", true}, {"transport", "dotnet-native"}, {"action", action},
                    {"deleted", deleted}, {"catalog", db.Name}, {"table", table}
                });
            }

            SetIfPresent(request, "expression", v => measure.Expression = v);
            SetIfPresent(request, "description", v => measure.Description = v);
            SetIfPresent(request, "displayFolder", v => measure.DisplayFolder = v);
            SetIfPresent(request, "formatString", v => measure.FormatString = v);
            db.Model.SaveChanges();
            return Json(new Dictionary<string, object> {
                {"success", true}, {"transport", "dotnet-native"}, {"action", action},
                {"catalog", db.Name}, {"table", table}, {"name", name}
            });
        }

        private static string TomTmsl(string request)
        {
            if (_tom == null || !_tom.Connected) throw new InvalidOperationException("TOM 未连接");
            string tmsl = StringField(request, "tmsl");
            if (string.IsNullOrEmpty(tmsl)) throw new InvalidOperationException("TMSL 内容不能为空");
            string catalog = StringField(request, "catalog");
            _tom.Execute(tmsl);
            return Json(new Dictionary<string, object> {
                {"success", true}, {"transport", "dotnet-native"},
                {"catalog", catalog}, {"package", StringField(request, "package")}
            });
        }

        private static string TomTmdlStructured(string request)
        {
            if (_tom == null || !_tom.Connected) throw new InvalidOperationException("TOM 未连接");
            string catalog = StringField(request, "catalog");
            Database db = string.IsNullOrEmpty(catalog) ? _tom.Databases[0] : _tom.Databases[catalog];
            if (db == null) throw new InvalidOperationException("数据库不存在: " + catalog);

            MetadataSerializationContext ctx = MetadataSerializationContext.Create(MetadataSerializationStyle.Tmdl);
            Database temp = new Database { CompatibilityLevel = db.CompatibilityLevel, Model = new Model() };
            using (var reader = new StringReader(StringField(request, "tmdl") ?? ""))
            {
                ctx.ReadFromDocument("script.tmdl", reader);
                ctx.UpdateModel(temp.Model);
            }
            int addedTables = 0;
            int replacedTables = 0;
            int addedMeasures = 0;
            int updatedMeasures = 0;
            var changedTables = new List<Table>();
            var changedMeasures = new List<Microsoft.AnalysisServices.Tabular.Measure>();
            int restoredRelationships = 0;
            int prunedMeasures = 0;

            // 与 Python deploy_tmdl_content 一致：度量值名全局唯一。同名度量值若
            // 存在于其它表，先移除，避免 TOM 保存时抛出重复名称错误。
            var incomingMeasures = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (Table sourceTable in temp.Model.Tables)
                foreach (var m in sourceTable.Measures) incomingMeasures.Add(m.Name);
            if (incomingMeasures.Count > 0)
            {
                var prune = new List<Microsoft.AnalysisServices.Tabular.Measure>();
                foreach (Table existing in db.Model.Tables)
                {
                    if (existing.Name == "Date" || existing.Name == "DateAutoTemplate") continue;
                    foreach (var m in existing.Measures)
                        if (incomingMeasures.Contains(m.Name)) prune.Add(m);
                }
                foreach (var m in prune) { m.Table.Measures.Remove(m); prunedMeasures++; }
            }

            foreach (Table sourceTable in temp.Model.Tables)
            {
                Table targetTable = db.Model.Tables.Find(sourceTable.Name);
                if (sourceTable.Measures.Count > 0 && targetTable == null)
                {
                    // 纯度量值表：按源表创建，保留 TMDL 定义。
                    targetTable = (Table)sourceTable.Clone();
                    db.Model.Tables.Add(targetTable);
                    addedTables++;
                    changedTables.Add(targetTable);
                }
                foreach (Microsoft.AnalysisServices.Tabular.Measure sourceMeasure in sourceTable.Measures)
                {
                    if (targetTable == null) break;
                    Microsoft.AnalysisServices.Tabular.Measure targetMeasure = targetTable.Measures.Find(sourceMeasure.Name);
                    if (targetMeasure == null)
                    {
                        targetMeasure = (Microsoft.AnalysisServices.Tabular.Measure)sourceMeasure.Clone();
                        targetTable.Measures.Add(targetMeasure);
                        addedMeasures++;
                    }
                    else if (targetMeasure.Expression != sourceMeasure.Expression)
                    {
                        targetMeasure.Expression = sourceMeasure.Expression;
                        updatedMeasures++;
                    }
                    else
                    {
                        continue;
                    }
                    changedMeasures.Add(targetMeasure);
                }
            }

            foreach (Table sourceTable in temp.Model.Tables)
            {
                if (sourceTable.Measures.Count > 0) continue;
                Table existing = db.Model.Tables.Find(sourceTable.Name);
                var backup = new List<Dictionary<string, object>>();
                if (existing != null)
                {
                    foreach (Relationship rel in db.Model.Relationships.ToList())
                    {
                        try
                        {
                            SingleColumnRelationship single = rel as SingleColumnRelationship;
                            if (single == null || single.FromColumn == null || single.ToColumn == null) continue;
                            if (single.FromTable.Name != sourceTable.Name && single.ToTable.Name != sourceTable.Name) continue;
                            backup.Add(new Dictionary<string, object> {
                                {"fromTable", single.FromTable.Name}, {"fromColumn", single.FromColumn.Name},
                                {"toTable", single.ToTable.Name}, {"toColumn", single.ToColumn.Name},
                                {"active", single.IsActive}, {"crossFilter", single.CrossFilteringBehavior},
                                {"fromCardinality", single.FromCardinality}, {"toCardinality", single.ToCardinality},
                                {"security", single.SecurityFilteringBehavior}
                            });
                            db.Model.Relationships.Remove(rel);
                        }
                        catch { }
                    }
                    db.Model.Tables.Remove(existing);
                    replacedTables++;
                }
                Table added = (Table)sourceTable.Clone();
                db.Model.Tables.Add(added);
                addedTables++;
                changedTables.Add(added);

                foreach (var item in backup)
                {
                    try
                    {
                        string ft = Convert.ToString(item["fromTable"]);
                        string fc = Convert.ToString(item["fromColumn"]);
                        string tt = Convert.ToString(item["toTable"]);
                        string tc = Convert.ToString(item["toColumn"]);
                        Column fromColumn = db.Model.Tables[ft].Columns[fc];
                        Column toColumn = db.Model.Tables[tt].Columns[tc];
                        SingleColumnRelationship rel = new SingleColumnRelationship {
                            FromColumn = fromColumn,
                            ToColumn = toColumn,
                            IsActive = Convert.ToBoolean(item["active"]),
                            CrossFilteringBehavior = (CrossFilteringBehavior)item["crossFilter"],
                            FromCardinality = (RelationshipEndCardinality)item["fromCardinality"],
                            ToCardinality = (RelationshipEndCardinality)item["toCardinality"],
                            SecurityFilteringBehavior = (SecurityFilteringBehavior)item["security"]
                        };
                        db.Model.Relationships.Add(rel);
                        restoredRelationships++;
                    }
                    catch { }
                }
            }

            if (prunedMeasures > 0 || changedTables.Count > 0 || changedMeasures.Count > 0) db.Model.SaveChanges();
            return Json(new Dictionary<string, object> {
                {"success", true}, {"transport", "dotnet-native"},
                {"addedTables", addedTables}, {"replacedTables", replacedTables},
                {"addedMeasures", addedMeasures}, {"updatedMeasures", updatedMeasures},
                {"prunedMeasures", prunedMeasures}, {"restoredRelationships", restoredRelationships},
                {"package", StringField(request, "package")}
            });
        }

        private static string TomTmdl(string request)
        {
            if (_tom == null || !_tom.Connected) throw new InvalidOperationException("TOM 未连接");
            string catalog = StringField(request, "catalog");
            string tmdl = StringField(request, "tmdl");
            Database db = string.IsNullOrEmpty(catalog) ? _tom.Databases[0] : _tom.Databases[catalog];
            if (db == null) throw new InvalidOperationException("数据库不存在: " + catalog);

            MetadataSerializationContext ctx = MetadataSerializationContext.Create(MetadataSerializationStyle.Tmdl);
            Database temp = new Database { CompatibilityLevel = db.CompatibilityLevel, Model = new Model() };
            using (var reader = new StringReader(tmdl ?? ""))
            {
                ctx.ReadFromDocument("script.tmdl", reader);
                ctx.UpdateModel(temp.Model);
            }
            int updated = 0;
            foreach (Function f in temp.Model.Functions)
            {
                Function existing = db.Model.Functions.Find(f.Name);
                if (existing != null)
                {
                    if (existing.Expression == f.Expression) continue;
                    db.Model.Functions.Remove(existing);
                }
                db.Model.Functions.Add(f.Clone());
                updated++;
            }
            if (updated > 0) db.Model.SaveChanges();
            return Json(new Dictionary<string, object> {
                {"success", true}, {"transport", "dotnet-native"}, {"updated", updated},
                {"package", StringField(request, "package")}
            });
        }

        private static string AdomdQuery(string request, int port)
        {
            string query = StringField(request, "query");
            string catalog = StringField(request, "catalog");
            int topN = Math.Max(0, IntField(request, "topN"));
            if (_adomd == null || _adomd.State != System.Data.ConnectionState.Open || _adomdPort != port)
            {
                if (_adomd != null) { try { _adomd.Close(); } catch { } try { _adomd.Dispose(); } catch { } }
                _adomd = new AdomdConnection("Provider=MSOLAP;Data Source=localhost:" + port + ";Timeout=60000");
                _adomd.Open();
                _adomdPort = port;
            }
            if (!string.IsNullOrEmpty(catalog) && _adomd.Database != catalog)
            {
                try { _adomd.ChangeDatabase(catalog); } catch { }
            }
            using (AdomdCommand cmd = _adomd.CreateCommand())
            {
                cmd.CommandText = query;
                using (AdomdDataReader reader = cmd.ExecuteReader())
                {
                    var columns = new List<string>();
                    for (int i = 0; i < reader.FieldCount; i++) columns.Add(reader.GetName(i));
                    var rows = new List<object>();
                    while (reader.Read() && rows.Count < topN)
                    {
                        var row = new Dictionary<string, object>();
                        for (int i = 0; i < reader.FieldCount; i++)
                        {
                            object v = reader.GetValue(i);
                            row[columns[i]] = v == null || v == DBNull.Value ? null : Convert.ToString(v);
                        }
                        rows.Add(row);
                    }
                    return Json(new Dictionary<string, object> {
                        {"success", true}, {"transport", "dotnet-native"}, {"data", rows},
                        {"columns", columns}, {"row_count", rows.Count}
                    });
                }
            }
        }

        private static void DisconnectTom()
        {
            if (_tom != null) { try { if (_tom.Connected) _tom.Disconnect(); } catch { } try { _tom.Dispose(); } catch { } }
            _tom = null;
        }

        // 文件夹改名：oldPath 精确匹配换 newPath，子路径保留后缀（对齐 Python update_folder_str）。
        private static string RewriteFolderPath(string folder, string oldPath, string newPath)
        {
            if (string.IsNullOrEmpty(folder)) return folder;
            string norm = folder.Replace('/', '\\').Trim();
            if (norm == oldPath) return newPath;
            string prefix = oldPath + "\\";
            if (norm.StartsWith(prefix, StringComparison.Ordinal)) return newPath + norm.Substring(oldPath.Length);
            return folder;
        }

        private static void SetIfPresent(string request, string key, Action<string> setter)
        {
            if (HasField(request, key)) setter(StringField(request, key) ?? "");
        }

        private static string Error(Exception ex, string request)
        {
            var map = new Dictionary<string, object> {
                {"success", false}, {"msg", ex.Message},
                {"err_type", ex.GetType().FullName}, {"transport", "dotnet-native"}
            };
            Exception inner = ex.InnerException;
            int depth = 0;
            while (inner != null && depth++ < 4)
            {
                map["inner" + depth] = inner.Message;
                inner = inner.InnerException;
            }
            return Json(map);
        }

        private static int Respond(string json)
        {
            lock (Sync)
            {
                _pending = Encoding.UTF8.GetBytes(json);
                return _pending.Length;
            }
        }

        private static string Json(Dictionary<string, object> map)
        {
            var sb = new StringBuilder();
            sb.Append('{');
            bool first = true;
            foreach (var kv in map)
            {
                if (!first) sb.Append(',');
                first = false;
                AppendString(sb, kv.Key);
                sb.Append(':');
                AppendValue(sb, kv.Value);
            }
            sb.Append('}');
            return sb.ToString();
        }

        private static void AppendValue(StringBuilder sb, object value)
        {
            if (value == null) { sb.Append("null"); return; }
            if (value is string) { AppendString(sb, Convert.ToString(value)); return; }
            if (value is bool) { sb.Append((bool)value ? "true" : "false"); return; }
            if (value is int || value is long || value is short || value is byte) { sb.Append(Convert.ToInt64(value)); return; }
            var dict = value as System.Collections.IDictionary;
            if (dict != null)
            {
                var map = new Dictionary<string, object>();
                foreach (System.Collections.DictionaryEntry entry in dict)
                    map[Convert.ToString(entry.Key)] = entry.Value;
                sb.Append(Json(map)); return;
            }
            var list = value as System.Collections.IEnumerable;
            if (list != null && !(value is string))
            {
                sb.Append('[');
                bool first = true;
                foreach (object item in list)
                {
                    if (!first) sb.Append(',');
                    first = false;
                    AppendValue(sb, item);
                }
                sb.Append(']');
                return;
            }
            AppendString(sb, Convert.ToString(value));
        }

        private static void AppendString(StringBuilder sb, string s)
        {
            sb.Append('"');
            foreach (char c in s ?? "")
            {
                if (c == '"' || c == '\\') sb.Append('\\');
                else if (c == '\n') { sb.Append("\\n"); continue; }
                else if (c == '\r') { sb.Append("\\r"); continue; }
                else if (c == '\t') { sb.Append("\\t"); continue; }
                else if (c < ' ') { sb.Append("\\u").Append(((int)c).ToString("x4")); continue; }
                sb.Append(c);
            }
            sb.Append('"');
        }

        private static bool HasField(string request, string key)
        {
            return request != null && request.Contains("\"" + key + "\"");
        }

        // Minimal JSON scalar extraction. Requests are produced by Rust serde_json
        // and never contain nested objects for these keys; strings are escaped.
        private static string StringField(string request, string key)
        {
            if (string.IsNullOrEmpty(request)) return null;
            string marker = "\"" + key + "\":";
            int pos = request.IndexOf(marker, StringComparison.Ordinal);
            if (pos < 0) return null;
            pos += marker.Length;
            while (pos < request.Length && char.IsWhiteSpace(request[pos])) pos++;
            if (pos >= request.Length || request[pos] != '"') return null;
            pos++;
            var sb = new StringBuilder();
            while (pos < request.Length)
            {
                char c = request[pos++];
                if (c == '"') break;
                if (c == '\\' && pos < request.Length)
                {
                    char e = request[pos++];
                    if (e == 'n') sb.Append('\n');
                    else if (e == 'r') sb.Append('\r');
                    else if (e == 't') sb.Append('\t');
                    else if (e == 'u' && pos + 4 <= request.Length)
                    {
                        sb.Append((char)Convert.ToInt32(request.Substring(pos, 4), 16));
                        pos += 4;
                    }
                    else sb.Append(e);
                }
                else sb.Append(c);
            }
            return sb.ToString();
        }

        private static string FirstField(string request, string key) { return StringField(request, key); }

        private static int IntField(string request, string key)
        {
            int v;
            string s = StringField(request, key);
            if (s != null && int.TryParse(s, out v)) return v;
            string marker = "\"" + key + "\":";
            int pos = request == null ? -1 : request.IndexOf(marker, StringComparison.Ordinal);
            if (pos < 0) return 0;
            pos += marker.Length;
            var sb = new StringBuilder();
            while (pos < request.Length && (char.IsDigit(request[pos]) || request[pos] == '-')) sb.Append(request[pos++]);
            return int.TryParse(sb.ToString(), out v) ? v : 0;
        }

        private static string[] ArrayField(string request, string key)
        {
            string marker = "\"" + key + "\":[";
            int pos = request == null ? -1 : request.IndexOf(marker, StringComparison.Ordinal);
            if (pos < 0) return new string[0];
            pos += marker.Length;
            var result = new List<string>();
            while (pos < request.Length && request[pos] != ']')
            {
                string value = StringFieldAt(request, ref pos);
                if (value != null) result.Add(value);
                else pos++;
            }
            return result.ToArray();
        }

        private static string StringFieldAt(string request, ref int pos)
        {
            while (pos < request.Length && char.IsWhiteSpace(request[pos])) pos++;
            if (pos >= request.Length || request[pos] != '"') return null;
            pos++;
            var sb = new StringBuilder();
            while (pos < request.Length)
            {
                char c = request[pos++];
                if (c == '"') break;
                if (c == '\\' && pos < request.Length) sb.Append(request[pos++]);
                else sb.Append(c);
            }
            return sb.ToString();
        }
    }
}
