using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Store.Application.Common.Interfaces;
using Store.Domain.Entities;
using Store.Infrastructure.Persistence;

namespace Store.Infrastructure.Push;

/// <summary>
/// Pushes new <see cref="Notification"/> rows to every subscribed device. Works off the table (PushedAt is null) rather than
/// the order request, so checkout never waits on a push service and a rolled-back order never sends anything.
/// </summary>
public sealed class PushDispatcher(IServiceScopeFactory scopes, ILogger<PushDispatcher> logger) : BackgroundService
{
    private static readonly TimeSpan Interval = TimeSpan.FromSeconds(5);
    /// <summary>After an outage, older alerts are only shown in the dashboard instead of flooding the phone.</summary>
    private static readonly TimeSpan MaxAge = TimeSpan.FromHours(1);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(Interval);
        try
        {
            while (await timer.WaitForNextTickAsync(stoppingToken))
            {
                try { await DispatchAsync(stoppingToken); }
                catch (Exception ex) when (!stoppingToken.IsCancellationRequested) { logger.LogError(ex, "Push dispatch failed"); }
            }
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { }
    }

    public async Task DispatchAsync(CancellationToken ct)
    {
        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<StoreDbContext>();
        var push = scope.ServiceProvider.GetRequiredService<IPushSender>();
        var oldest = DateTime.UtcNow - MaxAge;

        var pending = await db.Notifications.AsNoTracking()
            .Where(n => n.PushedAt == null && n.CreatedAt > oldest)
            .OrderBy(n => n.CreatedAt).Take(20).ToListAsync(ct);
        if (pending.Count == 0) return;

        // Claim first: a crash may drop a push (still visible in the dashboard) but can never repeat one.
        var ids = pending.Select(n => n.Id).ToList();
        var now = DateTime.UtcNow;
        await db.Notifications.Where(n => ids.Contains(n.Id)).ExecuteUpdateAsync(s => s.SetProperty(n => n.PushedAt, now), ct);

        var subscriptions = await db.PushSubscriptions.AsNoTracking().ToListAsync(ct);
        var results = await Task.WhenAll(subscriptions.Select(async subscription =>
        {
            var last = PushSendResult.Failed;
            foreach (var n in pending)
            {
                last = await push.SendAsync(subscription, ToPayload(n), ct);
                if (last == PushSendResult.Expired) break;
            }
            return (subscription.Id, Result: last);
        }));
        var expired = results.Where(r => r.Result == PushSendResult.Expired).Select(r => r.Id).ToList();
        if (expired.Count > 0) await db.PushSubscriptions.Where(s => expired.Contains(s.Id)).ExecuteDeleteAsync(ct);

        // "Accepted" is by the push service: the phone may still discard the alert.
        var accepted = results.Count(r => r.Result == PushSendResult.Sent);
        logger.Log(accepted > 0 ? LogLevel.Information : LogLevel.Warning,
            "Pushed {Notifications} notification(s): {Accepted} device(s) accepted, {Expired} expired, {Failed} failed",
            pending.Count, accepted, expired.Count, results.Length - accepted - expired.Count);
    }

    private static PushPayload ToPayload(Notification n) => new(
        n.Title, n.Message,
        n.RelatedOrderId is { } order ? $"orders/{order}" : n.RelatedProductId is { } product ? $"inventory/{product}/history" : "notifications",
        n.Id.ToString());
}
