// SPDX-License-Identifier: MIT
using System.Text.Json.Nodes;
using Kilnwarden.Hosting;
using Kilnwarden.Storage;

namespace Kilnwarden.Ops;

/// <summary>A backup one of the panel's backup schedules made: its schedule, Kiln.Saves' folder (backup_list's
/// <c>folder</c>), its name and when.</summary>
public sealed record OwnedBackup(string Schedule, string Folder, string Name, DateTimeOffset Created);

/// <summary>A backup as backup_list lists it.</summary>
public sealed record ListedBackup(string Folder, string Name, DateTimeOffset Created);

/// <summary>What keeping the newest <c>keep</c> of a schedule's own backups means now: the ones it keeps, the ones it
/// deletes now, and the one more it deletes after its next backup.</summary>
public sealed record RetentionPlan(IReadOnlyList<ListedBackup> Keeps, IReadOnlyList<ListedBackup> DeletesNow, IReadOnlyList<ListedBackup> DeletesAfterNext);

/// <summary>(0.1.5) Keep-K for backup schedules (Genshi, Nexus 301): the schedule deletes only backups it made itself.
/// Which ones it made is recorded here, in the panel's own data (schedules/owned-backups.json), when backup_create answers;
/// a backup someone made by hand, an update's backup, another schedule's, or anything that only looks like one is never in
/// this schedule's list, so it is never deleted. A backup is deleted only while backup_list still lists it with the same
/// folder and name (Kiln.Admin's backup_delete, Kiln 0.2.0-dev.31.31).</summary>
public sealed class OwnedBackupStore
{
    public const string File = "schedules/owned-backups.json";
    public const int Max = 2000;

    private readonly DataStore _data;
    private readonly object _gate = new();
    private List<OwnedBackup> _all;

    public OwnedBackupStore(DataStore data, IWebAdminLog log)
    {
        _data = data;
        _all = SavedCommandStore.Load<OwnedFile>(data, File, log)?.Backups ?? [];
    }

    public IReadOnlyList<OwnedBackup> Of(string schedule)
    {
        lock (_gate) return [.. _all.Where(b => b.Schedule == schedule)];
    }

    public void Add(OwnedBackup b)
    {
        lock (_gate)
        {
            _all = [.. _all.Where(x => x.Folder != b.Folder), b];
            if (_all.Count > Max) _all = [.. _all.OrderByDescending(x => x.Created).Take(Max)];
            Save();
        }
    }

    /// <summary>Forgets backups that are gone (deleted here, or by hand).</summary>
    public void Forget(IEnumerable<string> folders)
    {
        var set = folders.ToHashSet(StringComparer.Ordinal);
        if (set.Count == 0) return;
        lock (_gate)
        {
            _all = [.. _all.Where(x => !set.Contains(x.Folder))];
            Save();
        }
    }

    private void Save() => _data.WriteJson(File, new OwnedFile { Backups = _all });

    private sealed class OwnedFile
    {
        public int Format { get; set; } = 1;
        public List<OwnedBackup>? Backups { get; set; } = [];
    }

    /// <summary>backup_list's answer as <see cref="ListedBackup"/>s (entries without a folder or name are left out).</summary>
    public static IReadOnlyList<ListedBackup> Listed(JsonNode? data)
    {
        var arr = data as JsonArray ?? (data as JsonObject)?["backups"] as JsonArray ?? [];
        var out_ = new List<ListedBackup>();
        foreach (var n in arr)
        {
            if (n is not JsonObject o) continue;
            var folder = OpsHttp.Str(o, "folder");
            var name = OpsHttp.Str(o, "name");
            if (string.IsNullOrEmpty(folder) || string.IsNullOrEmpty(name)) continue;
            var created = DateTimeOffset.TryParse(OpsHttp.Str(o, "created"), System.Globalization.CultureInfo.InvariantCulture,
                System.Globalization.DateTimeStyles.AssumeUniversal, out var c) ? c : DateTimeOffset.MinValue;
            out_.Add(new ListedBackup(folder, name, created));
        }
        return out_;
    }

    /// <summary>The plan for <paramref name="keep"/>: only the schedule's own backups that are still listed with the same
    /// folder and name count, newest first; everything else is not looked at.</summary>
    public static RetentionPlan Plan(IEnumerable<OwnedBackup> owned, IEnumerable<ListedBackup> listed, int keep)
    {
        var mine = owned.ToDictionary(b => b.Folder, StringComparer.Ordinal);
        var ours = listed.Where(l => mine.TryGetValue(l.Folder, out var o) && o.Name == l.Name)
            .OrderByDescending(l => l.Created).ThenByDescending(l => l.Folder, StringComparer.Ordinal).ToList();
        var k = Math.Max(1, keep);
        var keeps = ours.Take(k).ToList();
        var now = ours.Skip(k).ToList();
        // after the next backup one more of today's kept ones goes (the oldest of them)
        var next = keeps.Count == k ? [keeps[^1]] : new List<ListedBackup>();
        return new RetentionPlan(keeps, now, next);
    }
}
