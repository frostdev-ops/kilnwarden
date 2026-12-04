// SPDX-License-Identifier: MIT
using System.Text.Json.Nodes;
using Kilnwarden.Hosting;
using Kilnwarden.Storage;

namespace Kilnwarden.Ops;

/// <summary>A write-ahead notice for a placement or Undo whose answer may be lost (a timeout, a restart, an op that threw
/// after the altar was placed, a base that did not show in time to record its owner). Never guess an altar's identity after
/// a restart: an admin checks Bases and acknowledges the notice. Until then no second placement is attempted.</summary>
internal sealed class AltarJournal
{
    internal const string File = "bases/altar-pending.json";
    private readonly DataStore _data;
    private readonly IWebAdminLog _log;
    private readonly object _gate = new();
    private JsonObject? _pending;

    public AltarJournal(DataStore data, IWebAdminLog log)
    {
        _data = data;
        _log = log;
        if (!data.Exists(File)) return;
        _pending = SavedCommandStore.Load<JsonObject>(data, File, log) ?? new JsonObject();
        log.Error(Warning!);
    }

    public string? Warning
    {
        get
        {
            lock (_gate)
            {
                if (_pending is null) return null;
                var intent = OpsHttp.Str(_pending, "action") == "undo" ? "Undo" : "Placement";
                return $"{intent} needs checking at X {_pending["x"]} · Z {_pending["z"]} " +
                    $"(entity {_pending["entity"]}, altar {_pending["altar"]}; requested owner: {_pending["owner"]?.ToJsonString() ?? "nobody"}). " +
                    "The result was not confirmed. Check its owner on Bases, or remove it there, before acknowledging this notice. Do not place it again.";
            }
        }
    }

    // Callers serialize mutations with the altar service's semaphore. Readers only get the warning, never mutable state.
    public void Save(JsonObject pending)
    {
        lock (_gate)
        {
            _data.WriteJson(File, pending);
            _pending = (JsonObject)pending.DeepClone();
        }
    }

    public void Report() => _log.Error(Warning!);

    public void Clear()
    {
        lock (_gate)
        {
            _data.Delete(File);
            _pending = null;
        }
    }
}
