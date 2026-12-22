using System;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text.RegularExpressions;
using Newtonsoft.Json.Linq;

public class CPHInline
{
    private static readonly object Gate = new object();
    private const string Secret = "__BRIDGE_SECRET__";
    private const string LedgerName = "ShoutoutDeskOBS.Ledger.v1";

    public bool Execute()
    {
        string key, request, op, operation, login, account;
        CPH.TryGetArg("sd_key", out key);
        CPH.TryGetArg("sd_request", out request);
        CPH.TryGetArg("sd_op", out op);
        CPH.TryGetArg("sd_operation", out operation);
        CPH.TryGetArg("sd_login", out login);
        CPH.TryGetArg("sd_account", out account);
        if (key != Secret || !IsGuid(request)) return false;
        JObject reply = new JObject { ["status"] = "failed", ["detail"] = "Bridge request failed" };
        bool reserved = false;
        try
        {
            lock (Gate)
            {
                var broadcaster = CPH.TwitchGetBroadcaster();
                if (broadcaster == null) throw new InvalidOperationException();
                string broadcasterId = broadcaster.UserId;
                if (op == "probe")
                {
                    var ledger = LoadLedger();
                    reply = IsGuid(operation) && ledger[operation] is JObject ? (JObject)ledger[operation].DeepClone() : new JObject { ["status"] = "unknown" };
                }
                else using (var client = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false }))
                {
                    client.Timeout = TimeSpan.FromSeconds(8);
                    client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", CPH.TwitchOAuthToken);
                    client.DefaultRequestHeaders.Add("Client-Id", CPH.TwitchClientId);
                    var streams = Get(client, "streams?user_id=" + Uri.EscapeDataString(broadcasterId));
                    bool live = ((JArray)streams["data"]).Count > 0;
                    if (op == "status")
                        reply = new JObject { ["status"] = "ok", ["live"] = live, ["account"] = broadcasterId, ["channel"] = broadcaster.UserLogin };
                    else if (op == "raid-read" && live && account == broadcasterId)
                    {
                        string route;
                        CPH.TryGetArg("sd_route", out route);
                        if (!Regex.IsMatch(route ?? "", @"\A(?:users|streams|channels|channels/followers|videos|clips|games)\?[a-zA-Z0-9_%=&.-]{1,4000}\z"))
                            throw new InvalidOperationException();
                        var page = Get(client, route);
                        // Only the total is needed, never return follower identities.
                        reply = new JObject { ["status"] = "ok", ["data"] = new JArray() };
                        if (route.StartsWith("channels/followers?")) reply["total"] = page["total"];
                        else foreach (JObject row in (JArray)page["data"])
                        {
                            var item = new JObject();
                            foreach (var keyName in new [] {"id","user_id","user_login","stream_id","started_at","game_name","created_at","duration","broadcaster_id","video_id","game_id","vod_offset","name"})
                                if (row[keyName] != null) item[keyName] = row[keyName];
                            ((JArray)reply["data"]).Add(item);
                        }
                    }
                    else if (op == "raid-post" && live && account == broadcasterId && Regex.IsMatch(login ?? "", @"\A[a-z0-9_]{1,25}\z"))
                    {
                        string message;
                        CPH.TryGetArg("sd_message", out message);
                        if (string.IsNullOrEmpty(message) || message.Length > 500 || Regex.IsMatch(message, @"[\r\n]") ||
                            !(message.StartsWith("Перед рейдом у @" + login + " была категория «") || message.StartsWith("За эфир у @" + login + ": «")))
                            throw new InvalidOperationException();
                        CPH.SendMessage(message);
                        reply = new JObject { ["status"] = "ok" };
                    }
                    else if ((op == "showcase-profile" || op == "showcase-clips" || op == "showcase-no-clips" || op == "showcase-clip-dispatched" || op == "showcase-clip-error") && account == broadcasterId && Regex.IsMatch(login ?? "", "^[a-z0-9_]{1,25}$"))
                    {
                        if (op == "showcase-no-clips" || op == "showcase-clip-dispatched" || op == "showcase-clip-error")
                        {
                            int rank, days;
                            CPH.TryGetArg("sd_rank", out rank); CPH.TryGetArg("sd_days", out days);
                            string title; CPH.TryGetArg("sd_title", out title);
                            string missing = !string.IsNullOrWhiteSpace(title) ? "У @" + login + " нет доступного клипа с таким названием." : rank > 0 && rank <= 10000 ? "У @" + login + " нет доступного клипа №" + rank + (days > 0 && days <= 36500 ? " за " + days + " дн." : " за всё время.") : "У @" + login + " нет доступных клипов для показа.";
                            CPH.SendMessage(op == "showcase-clip-dispatched" ? "Клип @" + login + " запущен." : op == "showcase-clip-error" ? "Не удалось подготовить или воспроизвести клип @" + login + "." : missing);
                            reply = new JObject { ["status"] = "ok" };
                        }
                        else
                        {
                            var users = (JArray)Get(client, "users?login=" + Uri.EscapeDataString(login))["data"];
                            if (users.Count == 0) reply = new JObject { ["status"] = "failed", ["detail"] = "Канал Twitch не найден." };
                            else if (op == "showcase-profile")
                            {
                                var channels = (JArray)Get(client, "channels?broadcaster_id=" + (string)users[0]["id"])["data"];
                                reply = new JObject { ["status"] = "ok", ["profile"] = new JObject { ["displayName"] = users[0]["display_name"], ["avatarUrl"] = users[0]["profile_image_url"], ["game"] = channels.Count > 0 ? channels[0]["game_name"] : "" } };
                            }
                            else
                            {
                                bool recent; int limit; long start, finish; string after;
                                CPH.TryGetArg("sd_recent", out recent);
                                CPH.TryGetArg("sd_limit", out limit); CPH.TryGetArg("sd_after", out after);
                                CPH.TryGetArg("sd_start", out start); CPH.TryGetArg("sd_end", out finish);
                                if (limit == 0) limit = 10;
                                if (limit < 1 || limit > 100 || (after != null && after.Length > 2000)) throw new Exception("Invalid clip page");
                                string query = "clips?first=" + limit + "&broadcaster_id=" + (string)users[0]["id"];
                                if (!string.IsNullOrEmpty(after)) query += "&after=" + Uri.EscapeDataString(after);
                                if (start != 0 || finish != 0)
                                {
                                    if (start < 1293840000000L || finish <= start) throw new Exception("Invalid clip dates");
                                    query += "&started_at=" + Uri.EscapeDataString(DateTimeOffset.FromUnixTimeMilliseconds(start).ToString("o")) + "&ended_at=" + Uri.EscapeDataString(DateTimeOffset.FromUnixTimeMilliseconds(finish).ToString("o"));
                                }
                                else if (recent)
                                {
                                    var end = DateTime.UtcNow;
                                    query += "&started_at=" + Uri.EscapeDataString(end.AddDays(-60).ToString("o")) + "&ended_at=" + Uri.EscapeDataString(end.ToString("o"));
                                }
                                var page = Get(client, query);
                                reply = new JObject { ["status"] = "ok", ["clips"] = page["data"], ["cursor"] = page["pagination"]?["cursor"] ?? "", ["catalogVersion"] = 1 };
                            }
                        }
                    }
                    else if (op == "profile" && Regex.IsMatch(login ?? "", "^[a-z0-9_]{1,25}$"))
                    {
                        var users = (JArray)Get(client, "users?login=" + Uri.EscapeDataString(login))["data"];
                        reply = new JObject { ["status"] = "ok", ["profile"] = users.Count == 0 ? null : new JObject { ["displayName"] = users[0]["display_name"], ["avatarUrl"] = users[0]["profile_image_url"] } };
                    }
                    else if (op == "send" && IsGuid(operation) && account == broadcasterId && Regex.IsMatch(login ?? "", "^[a-z0-9_]{1,25}$"))
                    {
                        var ledger = LoadLedger();
                        if (ledger[operation] is JObject && (string)ledger[operation]["status"] != "rate_limited") reply = (JObject)ledger[operation].DeepClone();
                        else if (!live) reply = new JObject { ["status"] = "offline" };
                        else
                        {
                            var users = (JArray)Get(client, "users?login=" + Uri.EscapeDataString(login))["data"];
                            if (users.Count == 0 || (string)users[0]["id"] == broadcasterId)
                                reply = new JObject { ["status"] = "failed", ["detail"] = "Канал не найден или выбран собственный канал" };
                            else
                            {
                                // Reserve before touching Twitch: a crash must not create a second shoutout.
                                ledger[operation] = new JObject { ["status"] = "unknown", ["createdAt"] = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() };
                                SaveLedger(ledger);
                                reserved = true;
                                string url = "https://api.twitch.tv/helix/chat/shoutouts?from_broadcaster_id=" + broadcasterId
                                    + "&moderator_id=" + broadcasterId + "&to_broadcaster_id=" + (string)users[0]["id"];
                                try
                                {
                                    using (var response = client.PostAsync(url, null).GetAwaiter().GetResult())
                                    {
                                        int code = (int)response.StatusCode;
                                        reply = new JObject { ["status"] = code == 204 ? "sent" : code == 429 ? "rate_limited" : code >= 500 ? "unknown" : "failed", ["http"] = code };
                                        if (code == 204) {
                                            reply["sentAt"] = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                                            reply["profile"] = new JObject { ["displayName"] = users[0]["display_name"], ["avatarUrl"] = users[0]["profile_image_url"] };
                                        }
                                        else reply["detail"] = code == 401 || code == 403 ? "Проверьте авторизацию Twitch и право на шотауты в Streamer.bot" : "Twitch отклонил запрос: HTTP " + code;
                                    }
                                }
                                catch { reply = new JObject { ["status"] = "unknown" }; }
                            }
                        }
                        reply["createdAt"] = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                        ledger[operation] = reply.DeepClone();
                        SaveLedger(ledger);
                    }
                }
            }
        }
        catch { reply = new JObject { ["status"] = reserved ? "unknown" : "failed", ["detail"] = "Не удалось проверить Twitch. Проверьте подключение аккаунта в Streamer.bot." }; }
        reply["app"] = "ShoutoutDesk";
        reply["version"] = 1;
        reply["requestId"] = request;
        CPH.WebsocketBroadcastJson(reply.ToString(Newtonsoft.Json.Formatting.None));
        return true;
    }
    private bool IsGuid(string value) { Guid id; return Guid.TryParse(value, out id); }
    private JObject Get(HttpClient client, string path)
    {
        using (var response = client.GetAsync("https://api.twitch.tv/helix/" + path).GetAwaiter().GetResult())
        {
            response.EnsureSuccessStatusCode();
            return JObject.Parse(response.Content.ReadAsStringAsync().GetAwaiter().GetResult());
        }
    }
    private JObject LoadLedger()
    {
        string saved = CPH.GetGlobalVar<string>(LedgerName, true);
        return string.IsNullOrEmpty(saved) ? new JObject() : JObject.Parse(saved);
    }
    private void SaveLedger(JObject ledger)
    {
        long cutoff = DateTimeOffset.UtcNow.AddDays(-30).ToUnixTimeMilliseconds();
        var expired = new System.Collections.Generic.List<string>();
        foreach (var item in ledger.Properties())
            if ((long?)item.Value["createdAt"] < cutoff) expired.Add(item.Name);
        foreach (string name in expired) ledger.Remove(name);
        CPH.SetGlobalVar(LedgerName, ledger.ToString(Newtonsoft.Json.Formatting.None), true);
    }
}
