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
            if (action == "create")
            {
                Table t = db.Model.Tables.Find(table);
                if (t == null) throw new InvalidOperationException("表不存在: " + table);
                if (t.Measures.Find(name) != null) throw new InvalidOperationException("度量值已存在: " + name);
                Microsoft.AnalysisServices.Tabular.Measure created = new Microsoft.AnalysisServices.Tabular.Measure { Name = name };
                t.Measures.Add(created);
                SetIfPresent(request, "expression", v => created.Expression = v);
                SetIfPresent(request, "description", v => created.Description = v);
                SetIfPresent(request, "displayFolder", v => created.DisplayFolder = v);
                SetIfPresent(request, "formatString", v => created.FormatString = v);
                db.Model.SaveChanges();
                return Json(new Dictionary<string, object> {
                    {"success", true}, {"transport", "dotnet-native"}, {"action", action},
                    {"catalog", db.Name}, {"table", table}, {"name", name}
                });
            }
            if (action == "alter")
            {
                Table t = db.Model.Tables.Find(table);
                if (t == null) throw new InvalidOperationException("表不存在: " + table);
                string oldName = StringField(request, "oldName");
                if (string.IsNullOrEmpty(oldName)) oldName = name;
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
            if (action == "delete" || action == "deletemany")
            {
                int deleted = 0;
                if (action == "deletemany")
                {
                    foreach (string measureName in ArrayField(request, "names"))
                    {
                        Microsoft.AnalysisServices.Tabular.Measure m = tbl.Measures.Find(measureName);
                        if (m == null) throw new InvalidOperationException("度量值不存在: " + measureName);
                        tbl.Measures.Remove(m);
                        deleted++;
                    }
                }
                else
                {
                    tbl.Measures.Remove(measure);
                    deleted = 1;
                }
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
